import { describe, expect, it } from "vitest";
import { DECOR_BODIES, buildWorld, decorBodyBox } from "../../../apps/showcase-pips-big-leap/src/game/world";
import { WORLDS } from "../../../apps/showcase-pips-big-leap/src/game/worlds";

describe("oak trees as camera obstacles", () => {
  it("cover the trunk Pip collides with, so the follow camera never ends up inside it", () => {
    let trees = 0;
    for (const world of WORLDS) {
      const { cameraObstacles } = buildWorld(world);
      for (const d of world.decor.filter((decor) => decor.kind === "tree")) {
        const trunk = decorBodyBox(DECOR_BODIES.tree![0]!, d.x, d.y, d.z, d.yaw ?? 0, d.s ?? 1);
        const covered = cameraObstacles.some((o) => Math.hypot(o.x - trunk.x, o.z - trunk.z) < 1e-6 && o.radius >= 1.2 * (d.s ?? 1) - 1e-6 && o.height >= trunk.hy * 2 - 1e-6);
        expect(covered, `${world.id} ${d.id}`).toBe(true);
        trees += 1;
      }
    }
    expect(trees).toBeGreaterThan(0);
  });
});
