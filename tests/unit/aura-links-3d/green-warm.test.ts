import { describe, expect, it, vi } from "vitest";
import { warmGreen } from "../../../apps/showcase-aura-links-3d/src/game/greenWarm";
import { COURSES, buildHoleTerrain } from "../../../apps/showcase-aura-links-3d/src/game/courses";

const course = Object.values(COURSES)[0]!;
const terrain = buildHoleTerrain(course, course.holes[0]!);

function fixture() {
  const stop = vi.fn();
  const burst = vi.fn(() => ({ stop }));
  const setPose = vi.fn();
  const stepAsync = vi.fn(async (_dt: number) => {});
  const effects = { burst, runtime: "on" };
  const app = { camera: { setPose }, effects, stepAsync };
  const settle = vi.fn(async () => {});
  const run = (current = () => true) => warmGreen(app as never, terrain, current, settle);
  return { run, stop, burst, effects, setPose, stepAsync, settle };
}

describe("Links green warmup", () => {
  it("submits both approaches and the cup light before cleaning up the particles and light", async () => {
    const f = fixture();
    await f.run();
    expect(f.setPose).toHaveBeenCalledTimes(2);
    const [first, second] = f.setPose.mock.calls.map(([pose]) => pose);
    expect(first.target).toEqual(terrain.cup);
    expect(second.target).toEqual(terrain.cup);
    expect(first.position[2] + second.position[2]).toBeCloseTo(terrain.cup[2] * 2);
    expect(f.burst).toHaveBeenCalledWith("links-holeout-ring", expect.any(Array), expect.objectContaining({ camera: false }));
    expect(f.settle).toHaveBeenCalledOnce();
    expect(f.stop).toHaveBeenCalledOnce();
    expect(f.stepAsync.mock.calls.slice(3).reduce((sum, [dt]) => sum + dt, 0)).toBeGreaterThanOrEqual(0.3);
  });

  it("leaves disabled effects off", async () => {
    const f = fixture();
    f.effects.runtime = "off";
    await f.run();
    expect(f.burst).not.toHaveBeenCalled();
    expect(f.stepAsync).toHaveBeenCalledTimes(2);
  });

  it("leaves a replacement scene alone", async () => {
    const f = fixture();
    await f.run(() => f.stepAsync.mock.calls.length === 0);
    expect(f.stepAsync).toHaveBeenCalledOnce();
    expect(f.burst).not.toHaveBeenCalled();
  });

  it("retires the staged effect if compilation fails", async () => {
    const f = fixture();
    f.settle.mockRejectedValueOnce(new Error("compile failed"));
    await expect(f.run()).rejects.toThrow("compile failed");
    expect(f.stop).toHaveBeenCalledOnce();
  });
});
