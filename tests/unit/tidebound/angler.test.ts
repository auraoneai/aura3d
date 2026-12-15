import { expect, it, vi } from "vitest";
import type { AuraApp } from "@aura3d/engine";
import { buildScene, createArtRig } from "../../../apps/showcase-tidebound/src/game/art";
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
