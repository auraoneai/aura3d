import { expect, it, vi } from "vitest";
import { createAuraRuntimeNodeRegistry } from "../../../packages/engine/src/agent-api/app/runtimeNodes";
import { buildThermalDriftScene, IDS } from "../../../apps/showcase-heatsink/src/scene";
import { CIRCUITS } from "../../../apps/showcase-heatsink/src/data";
import { warmRaceGraphics } from "../../../apps/showcase-heatsink/src/vfx";

it("warms transient geometry with both lighting states and restores every pose even on a failed draw", () => {
  const registry = createAuraRuntimeNodeRegistry(buildThermalDriftScene({ circuit: CIRCUITS.grand }).toJSON());
  const nodes = [IDS.ring, IDS.missile, IDS.incoming, IDS.mine, IDS.plasmaBurst, IDS.sparksBurst].map(id => registry.require(id));
  const snapshot = () => nodes.map(h => ({ position: [...h.position], visible: h.visible }));
  const before = snapshot();
  const clear = vi.fn();
  const stop = vi.fn();
  const advance = vi.fn();
  const frames: ReturnType<typeof snapshot>[] = [];
  const burst = vi.fn(() => ({ id: "warm", alive: true, stop, setPosition() {} }));
  const run = (fail: boolean) => warmRaceGraphics({
    effects: { burst },
    step() {
      frames.push(snapshot());
      if (fail) throw new Error("interrupted");
    },
    advance
  }, [0, 1, -18], nodes, [{ clear }, undefined], false);
  run(false);
  expect(frames).toHaveLength(3);
  expect(frames.flat().every(n => n.visible)).toBe(true);
  expect(frames[0]).not.toEqual(frames[1]);
  expect(burst).toHaveBeenCalledOnce();
  expect(stop).toHaveBeenCalledWith({ immediate: true });
  expect(advance).toHaveBeenCalledOnce();
  expect(snapshot()).toEqual(before);
  expect(() => run(true)).toThrow("interrupted");
  expect(snapshot()).toEqual(before);
  expect(clear).toHaveBeenCalledTimes(2);
});
