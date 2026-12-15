import { describe, expect, it, vi } from "vitest";
import * as shaders from "../../../apps/showcase-cross-hop/src/game/surfaceShaders";
import { bindApp, buildScene, setLookMode, stageGameplayResources } from "../../../apps/showcase-cross-hop/src/game/core";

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

  it("draws all spectators and conditional actors and restores their opening poses", () => {
    const names = ["hawk", "pod", "rail-warn-cone", "hawk-ground-shadow", "player-hop-ring",
      ...Array.from({ length: 11 }, (_, i) => `spectator-${i}`)];
    const nodes = new Map(names.map((id, i) => [id, {
      position: [i, 0, -i], visible: i % 2 === 0,
      setPosition: vi.fn(), setVisible: vi.fn()
    }] as const));
    bindApp({ nodes } as never);
    const restore = stageGameplayResources();
    for (const node of nodes.values()) {
      expect(node.setPosition).toHaveBeenCalledWith(0, 0.1, -2);
      expect(node.setVisible).toHaveBeenCalledWith(true);
    }
    restore();
    for (const node of nodes.values()) {
      expect(node.setPosition).toHaveBeenLastCalledWith(...node.position);
      expect(node.setVisible).toHaveBeenLastCalledWith(node.visible);
    }
  });

  it("mounts the actual takeoff, landing and lava atlas colors", () => {
    setLookMode("vivid");
    const material = vi.spyOn(shaders, "flipbookQuadMaterial");
    try {
      buildScene();
      const colors = (kind: string) => new Set(material.mock.calls
        .filter(([effect]) => effect === kind)
        .map(([, tint]) => tint.join(",")));
      expect(colors("dust")).toEqual(new Set(["242,234,214", "244,236,218", "255,146,68"]));
      expect(colors("ripple")).toEqual(new Set(["188,238,255", "196,244,255"]));
    } finally {
      material.mockRestore();
    }
  });

  it("parks the landing atlases and retires every warmup burst before play", () => {
    setLookMode("vivid");
    const quads = [0, 1, 2, 3].flatMap((slot) => [`vfx-dust-${slot}`, `vfx-ripple-${slot}`]);
    const nodes = new Map([...quads, "vfx-fb-dust", "vfx-fb-ripple", "vfx-fb-sparks"]
      .map((id) => [id, { setPosition: vi.fn(), setScale: vi.fn() }] as const));
    const burst = vi.fn(() => ({ stop: vi.fn() }));
    const ribbon = { setPosition: vi.fn(), stop: vi.fn() };
    const trail = vi.fn(() => ribbon);
    bindApp({ nodes, effects: { registerPreset: vi.fn(), burst, trail } } as never);
    const restore = stageGameplayResources();
    for (const node of nodes.values()) expect(node.setPosition).toHaveBeenCalledWith(0, 0.1, -2);
    for (const id of quads) expect(nodes.get(id)!.setScale).toHaveBeenCalledWith([1, 1, 1]);
    expect(burst).toHaveBeenCalledTimes(5);
    expect(trail).toHaveBeenCalledWith("player", expect.objectContaining({ width: 0.14 }));
    expect(ribbon.setPosition).toHaveBeenCalledTimes(2);
    expect(ribbon.setPosition.mock.calls[0]![0]).not.toEqual(ribbon.setPosition.mock.calls[1]![0]);
    restore();
    expect(ribbon.stop).toHaveBeenCalledWith({ immediate: true });
    for (const node of nodes.values()) expect(node.setPosition).toHaveBeenLastCalledWith(0, -999, 0);
    for (const id of quads) expect(nodes.get(id)!.setScale).toHaveBeenLastCalledWith([0.001, 1, 0.001]);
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
