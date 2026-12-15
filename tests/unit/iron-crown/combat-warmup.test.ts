import { describe, expect, it, vi } from "vitest";
import { warmCombat } from "../../../apps/showcase-iron-crown/src/game/combatWarmup";

function fixture() {
  const placements = new Map<string, ReturnType<typeof vi.fn>>();
  const stop = vi.fn();
  const burst = vi.fn(() => ({ stop }));
  const app = {
    effects: { burst },
    nodes: { get(id: string) {
      const setPosition = vi.fn();
      placements.set(id, setPosition);
      return { setPosition };
    } }
  };
  const step = vi.fn();
  const controller = new AbortController();
  const run = (reduced: boolean, settle: () => Promise<unknown>) =>
    warmCombat(app as never, reduced, controller.signal, step, settle);
  return { run, step, placements, burst, stop, controller };
}

describe("Iron Crown combat warmup", () => {
  it("draws a guard, a special and an overlapping hit before removing every effect", async () => {
    const f = fixture();
    const passes: number[] = [];
    await f.run(false, async () => passes.push(f.burst.mock.calls.length));
    expect(passes).toEqual([1, 2, 3]);
    expect(f.burst.mock.calls.map((args: unknown[]) => args[0])).toEqual(["ic-guard-ember", "ic-special-burst", "ic-forge-spark"]);
    expect(f.stop).toHaveBeenCalledTimes(3);
    expect(f.placements.size).toBe(6);
    for (const place of f.placements.values()) expect(place).toHaveBeenLastCalledWith(0, -40, 0);
    expect(f.step.mock.calls.slice(3).reduce((sum, [dt]) => sum + dt, 0)).toBeGreaterThanOrEqual(0.3);
    expect(f.step).toHaveBeenLastCalledWith(0);
  });

  it("settles reduced-flash presets together with only the dust overlay", async () => {
    const f = fixture();
    const settle = vi.fn(async () => {});
    await f.run(true, settle);
    expect(settle).toHaveBeenCalledOnce();
    expect([...f.placements.keys()]).toEqual(["ic-flipbook-dust"]);
    expect(f.stop).toHaveBeenCalledTimes(3);
  });

  it("cleans up on compile errors and propagates the failure", async () => {
    const f = fixture();
    await expect(f.run(false, async () => { throw new Error("compile failed"); })).rejects.toThrow("compile failed");
    expect(f.stop).toHaveBeenCalledOnce();
    for (const place of f.placements.values()) expect(place).toHaveBeenLastCalledWith(0, -40, 0);
  });

  it("never touches a disposed host after an asynchronous compile", async () => {
    const f = fixture();
    await f.run(false, async () => f.controller.abort());
    expect(f.burst).toHaveBeenCalledOnce();
    expect(f.step).toHaveBeenCalledOnce();
    expect(f.stop).not.toHaveBeenCalled();
  });
});
