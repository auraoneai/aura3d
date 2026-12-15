import { expect, it, vi } from "vitest";
import { createBankCamera } from "../../src/camera-rig";
import { prepareBankHall, warmBankHall } from "../../src/hall-warmup";

it.each([16 / 9, 9 / 16, 0.2])("covers the hall at aspect %f and restores the player's view", (aspect) => {
  const { pose } = createBankCamera({ aspect, aimAngle: 0 });
  const draw = vi.fn();
  warmBankHall(aspect, pose, false, draw);
  expect(draw).toHaveBeenCalledTimes(3);
  const [wide, visible] = draw.mock.calls[0]!;
  const halfHeight = (wide.position[2] - 4) * Math.tan(wide.fov * Math.PI / 360);
  expect(halfHeight * aspect).toBeGreaterThan(6);
  expect(halfHeight).toBeGreaterThan(3);
  expect(visible).toBe(true);
  const [pendant, lampOn] = draw.mock.calls[1]!;
  expect(lampOn).toBe(true);
  expect(pendant.position[1]).toBeLessThan(1);
  expect(pendant.target).toEqual([0, 1, 0]);
  expect(pendant.fov).toBeLessThan(wide.fov);
  expect(draw).toHaveBeenLastCalledWith(pose, false);
});

it("restores the camera when the hall draw fails and propagates the failure", () => {
  const { pose } = createBankCamera({ aspect: 1, aimAngle: 0 });
  const draw = vi.fn().mockImplementationOnce(() => { throw new Error("render failed"); });
  expect(() => warmBankHall(1, pose, true, draw)).toThrow("render failed");
  expect(draw).toHaveBeenLastCalledWith(pose, true);
});

it("restores parked guides before drawing the playing view", () => {
  const { pose } = createBankCamera({ aspect: 1, aimAngle: 0 });
  const guide = { visible: false, position: [0, -30, 0] as [number, number, number] };
  const live = { visible: true, position: [1, 0, 1] as [number, number, number] };
  warmBankHall(1, pose, true, (view) => {
    expect(guide.visible).toBe(view !== pose);
    expect(guide.position[1]).toBe(view === pose ? -30 : -2);
    expect(live.position).toEqual([1, 0, 1]);
  }, [guide, live, undefined]);
});

it.each(["webgpu", "webgl2"])("submits all hall views on %s before the break without advancing play", async backend => {
  const { pose } = createBankCamera({ aspect: 1, aimAngle: 0 });
  const calls: string[] = [];
  const app = {
    backend,
    camera: { setPose: vi.fn() },
    precompile: async () => { await Promise.resolve(); calls.push("compiled"); },
    cutCamera: () => calls.push("cut"),
    step: (dt: number) => calls.push("step " + dt)
  };
  const lamp = vi.fn();
  await prepareBankHall(app as never, () => false, 1, pose, false, lamp, []);
  expect(calls).toEqual(["compiled", "cut", "step 0", "cut", "step 0", "cut", "step 0"]);
  expect(app.camera.setPose).toHaveBeenLastCalledWith(pose);
  expect(lamp).toHaveBeenLastCalledWith(false);
});

it("does not submit a hall draw after disposal during compilation", async () => {
  const { pose } = createBankCamera({ aspect: 1, aimAngle: 0 });
  let disposed = false;
  const app = { camera: { setPose: vi.fn() }, step: vi.fn(), precompile: async () => { disposed = true; } };
  await prepareBankHall(app as never, () => disposed, 1, pose, false, vi.fn(), []);
  expect(app.camera.setPose).not.toHaveBeenCalled();
  expect(app.step).not.toHaveBeenCalled();
});
