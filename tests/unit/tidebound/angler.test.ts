import { expect, it, vi } from "vitest";
import type { AuraApp } from "@aura3d/engine";
import { buildScene, createArtRig, warmAngler } from "../../../apps/showcase-tidebound/src/game/art";
import { createTideboundSim } from "../../../apps/showcase-tidebound/src/game/sim";

it("starts the angler on the same looping pose used for demo restarts", () => {
  const player = buildScene().nodes.find(node => "name" in node && node.name === "player");
  const play = vi.fn();
  const rig = createArtRig({
    nodes: { get: (id: string) => id === "player-model" ? { play } : undefined }
  } as unknown as AuraApp);
  const sim = createTideboundSim(123);
  sim.beginDemo();
  rig.update(sim.state(), 0);
  expect(play).not.toHaveBeenCalled();
  rig.reset();
  rig.update(sim.state(), 0);
  expect(play).toHaveBeenCalledTimes(1);
  expect(play).toHaveBeenCalledWith("Idle", { loop: true, speed: 1 });
  const [clip, options] = play.mock.calls[0]!;
  expect(player).toMatchObject({
    children: expect.arrayContaining([expect.objectContaining({
      runtime: expect.objectContaining({ id: "player-model" }),
      animation: expect.objectContaining({ clip, ...options })
    })])
  });
});

function warmFixture() {
  const calls: (string | number)[] = [];
  let disposed = false;
  const app = {
    nodes: { get: (id: string) => id === "player-model" ? { play: (clip: string) => calls.push(clip) } : undefined },
    stepAsync: vi.fn(async (dt: number) => { calls.push(dt); }),
    precompile: async () => { calls.push("compile"); },
    renderTermination: () => disposed ? { state: "disposed" } : undefined
  };
  return { app, calls, dispose: () => { disposed = true; } };
}

it("draws moving poses after compilation and presents Idle before revealing the angler", async () => {
  const { app, calls } = warmFixture();
  await warmAngler(app as unknown as AuraApp);
  expect(calls).toEqual(["Walk", 0, "compile", 1 / 15, 1 / 15, "Idle", 0]);
});

it("stops warming without touching a disposed model", async () => {
  const { app, calls, dispose } = warmFixture();
  app.precompile = async () => dispose();
  await warmAngler(app as unknown as AuraApp);
  expect(calls).toEqual(["Walk", 0]);
});

it("restores Idle if the warm draw fails and propagates the error", async () => {
  const { app, calls } = warmFixture();
  app.stepAsync.mockRejectedValueOnce(new Error("draw failed"));
  await expect(warmAngler(app as unknown as AuraApp)).rejects.toThrow("draw failed");
  expect(calls).toEqual(["Walk", "Idle"]);
});
