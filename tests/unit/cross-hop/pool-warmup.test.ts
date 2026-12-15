import { describe, expect, it, vi } from "vitest";
import { bindApp, stageEmptyPools } from "../../../apps/showcase-cross-hop/src/game/core";

describe("Cross Hop pool warmup", () => {
  it("stages a mounted pool in the frustum and restores all hidden slots", () => {
    const setInstances = vi.fn();
    const get = (name: string) => name === "pool-train" ? { setInstances } : undefined;
    bindApp({ nodes: { get } } as never);
    const restore = stageEmptyPools();
    expect(setInstances).toHaveBeenCalledOnce();
    const staged = setInstances.mock.calls[0]![0];
    expect(staged[0].position).toEqual([0, -0.4, -2]);
    restore();
    const parked = setInstances.mock.calls[1]![0];
    expect(parked).toHaveLength(staged.length);
    for (const spec of parked) expect(spec.position[1]).toBe(-999);
  });

  it("restores any preceding pools if staging fails", () => {
    const setInstances = vi.fn();
    const get = (name: string) => {
      if (name === "pool-car") return { setInstances };
      if (name === "pool-truck") throw new Error("missing model");
      return undefined;
    };
    bindApp({ nodes: { get } } as never);
    expect(stageEmptyPools).toThrow("missing model");
    expect(setInstances).toHaveBeenCalledTimes(2);
    expect(setInstances.mock.calls[1]![0][0].position[1]).toBe(-999);
  });
});
