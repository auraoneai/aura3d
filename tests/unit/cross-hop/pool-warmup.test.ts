import { describe, expect, it, vi } from "vitest";
import { bindApp, setLookMode, stageGameplayResources } from "../../../apps/showcase-cross-hop/src/game/core";

describe("Cross Hop pool warmup", () => {
  it("stages a mounted pool in the frustum and restores all hidden slots", () => {
    const setInstances = vi.fn();
    const get = (name: string) => name === "pool-train" ? { setInstances } : undefined;
    bindApp({ nodes: { get } } as never);
    const restore = stageGameplayResources();
    expect(setInstances).toHaveBeenCalledOnce();
    const staged = setInstances.mock.calls[0]![0];
    expect(staged[0].position).toEqual([0, -0.4, -2]);
    restore();
    const parked = setInstances.mock.calls[1]![0];
    expect(parked).toHaveLength(staged.length);
    for (const spec of parked) expect(spec.position[1]).toBe(-999);
  });

  it("parks the landing atlases and retires every warmup burst before play", () => {
    setLookMode("vivid");
    const nodes = new Map(["vfx-dust-0", "vfx-ripple-0", "vfx-fb-dust", "vfx-fb-ripple", "vfx-fb-sparks"]
      .map((id) => [id, { setPosition: vi.fn() }] as const));
    const burst = vi.fn(() => ({ stop: vi.fn() }));
    bindApp({ nodes, effects: { registerPreset: vi.fn(), burst } } as never);
    const restore = stageGameplayResources();
    for (const node of nodes.values()) expect(node.setPosition).toHaveBeenCalledWith(0, 0.1, -2);
    expect(burst).toHaveBeenCalledTimes(5);
    restore();
    for (const node of nodes.values()) expect(node.setPosition).toHaveBeenLastCalledWith(0, -999, 0);
    for (const result of burst.mock.results) expect(result.value.stop).toHaveBeenCalledOnce();
  });

  it("restores any preceding pools if staging fails", () => {
    const setInstances = vi.fn();
    const get = (name: string) => {
      if (name === "pool-car") return { setInstances };
      if (name === "pool-truck") throw new Error("missing model");
      return undefined;
    };
    bindApp({ nodes: { get } } as never);
    expect(stageGameplayResources).toThrow("missing model");
    expect(setInstances).toHaveBeenCalledTimes(2);
    expect(setInstances.mock.calls[1]![0][0].position[1]).toBe(-999);
  });
});
