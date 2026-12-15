import { expect, it } from "vitest";
import { halfPitchWarmPose, warmStadiumMotion, type WarmHalf } from "../../../apps/showcase-aura-fc-3d/src/game/stadiumWarm";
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
  const shots: (WarmHalf | null)[] = [];
  await warmStadiumMotion(app, () => true, side => shots.push(side));
  expect(shots).toEqual([-1, 1, null]);
  expect(frames).toHaveLength(4);
  expect(frames[0]).toBeGreaterThan(0);
  expect(frames[1]).toBeGreaterThan(frames[0]!);
  expect(pending).toBe(false);
});

it("stops advancing once the venue changes or the card lifts", async () => {
  let covered = true;
  let submitted = 0;
  const app = { async stepAsync() { submitted++; covered = false; } };
  await warmStadiumMotion(app, () => covered, () => {});
  await warmStadiumMotion(app, () => covered, () => {});
  expect(submitted).toBe(1);
});

it.each([16 / 9, 1, 390 / 844])("covers the keepers, fans and midfield in the nearer shots at aspect %s", aspect => {
  for (const side of [-1, 1] as const) {
    const { eye: [x, y, z], target, fov } = halfPitchWarmPose(side, aspect);
    expect(target).toEqual([side * PITCH_HX / 2, 0, 0]);
    expect(y).toBeLessThan(stadiumWarmPose(aspect).eye[1]);
    const distance = Math.hypot(y, z);
    for (const depth of [-PITCH_HZ - 3, PITCH_HZ]) {
      const forward = distance - (3 * y + depth * z) / distance;
      const limit = forward * Math.tan(fov * Math.PI / 360);
      expect(Math.abs((3 * z - depth * y) / distance)).toBeLessThan(limit);
      expect(Math.abs(x) + 1).toBeLessThan(limit * aspect);
    }
  }
});

it("releases the half-pitch camera after a failed submission", async () => {
  const shots: (WarmHalf | null)[] = [];
  const app = { async stepAsync() { throw new Error("device lost"); } };
  await expect(warmStadiumMotion(app, () => true, side => shots.push(side))).rejects.toThrow("device lost");
  expect(shots).toEqual([-1, null]);
});
