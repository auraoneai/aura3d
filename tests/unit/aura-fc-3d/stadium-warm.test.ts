import { expect, it } from "vitest";
import { stadiumWarmPose } from "../../../apps/showcase-aura-fc-3d/src/game/camera";
import { PITCH_HX, PITCH_HZ } from "../../../apps/showcase-aura-fc-3d/src/game/dims";

it.each([16 / 9, 4 / 3, 1, 9 / 16, 390 / 844])("warms both goal lines and the stadium props at aspect %s", aspect => {
  const { eye: [x, y, z], target, fov } = stadiumWarmPose(aspect);
  expect(x).toBe(0);
  expect(target).toEqual([0, 0, 0]);
  // Project the corners of the volume enclosing the cranes, trophy, dugouts, stands, fans and goalkeepers.
  const distance = Math.hypot(y, z);
  const tan = Math.tan(fov * Math.PI / 360);
  for (const height of [0, 10]) {
    for (const side of [-1, 1]) {
      const depth = side * (PITCH_HZ + 11);
      const forward = distance - (height * y + depth * z) / distance;
      const vertical = (height * z - depth * y) / distance;
      expect(Math.abs(vertical)).toBeLessThan(forward * tan);
      expect(PITCH_HX + 10).toBeLessThan(forward * tan * aspect);
    }
  }
});
