import { expect, it } from "vitest";
import { warmStadiumMotion } from "../../../apps/showcase-aura-fc-3d/src/game/stadiumWarm";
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

it("submits distinct animation frames for both palette textures while the venue is covered", async () => {
  const frames: number[] = [];
  let pending = false;
  const app = { async stepAsync(dt: number) {
    expect(pending).toBe(false);
    pending = true;
    await Promise.resolve();
    frames.push((frames.at(-1) ?? 0) + dt);
    pending = false;
  } };
  await warmStadiumMotion(app, () => true);
  expect(frames).toHaveLength(2);
  expect(frames[0]).toBeGreaterThan(0);
  expect(frames[1]).toBeGreaterThan(frames[0]!);
  expect(pending).toBe(false);
});

it("stops advancing once the venue changes or the card lifts", async () => {
  let covered = true;
  let submitted = 0;
  const app = { async stepAsync() { submitted++; covered = false; } };
  await warmStadiumMotion(app, () => covered);
  await warmStadiumMotion(app, () => covered);
  expect(submitted).toBe(1);
});
