import { describe, expect, it, vi } from "vitest";
import { createGlintShards, FRAME, frameBoxes, glintBurst, GLINT_SHARD_LIMIT, GLINT_SHARDS_NODE, glintTier, type GlintTier } from "../../../apps/showcase-dot-dash-3d/src/game/glintShards";
import { ACTOR, buildScene } from "../../../apps/showcase-dot-dash-3d/src/game/world";

const setup = (tier: GlintTier = "full", wallAt: (x: number, z: number) => boolean = () => false) => {
  const node = { setInstanceMatrices: vi.fn(), setVisible: vi.fn() };
  return { node, shards: createGlintShards({ resolve: () => node, tier: () => tier, reducedMotion: () => false, wallAt }) };
};
const run = (s: ReturnType<typeof setup>["shards"], seconds: number) => { for (let i = 0; i < seconds * 60; i++) s.step(1 / 60); };

describe("Glint Courier shards", () => {
  it("keeps to the tier's limit, and to none on low", () => {
    expect(glintTier({ webgpu: true, coarse: false, low: false })).toBe("full");
    expect(glintTier({ webgpu: false, coarse: false, low: false })).toBe("mobile");
    expect(glintTier({ webgpu: true, coarse: true, low: false })).toBe("mobile");
    expect(glintTier({ webgpu: true, coarse: false, low: true })).toBe("low");
    for (const tier of ["full", "mobile", "low"] as const) {
      const { shards } = setup(tier);
      for (let i = 0; i < 12; i++) shards.burst(glintBurst("orb", [0, 0.35, 0], "#b06cff"));
      expect(shards.live, tier).toBe(GLINT_SHARD_LIMIT[tier]);
    }
  });

  it("stays in its corridor, settles, then costs nothing", () => {
    const { node, shards } = setup("full", (x) => Math.abs(x) > 0.5);
    shards.burst(glintBurst("sentry", [0, 0.35, 0], "#ff2a2a"));
    run(shards, 2.5);
    expect(shards.live).toBe(20);
    expect(shards.flying).toBe(0);
    const matrices = node.setInstanceMatrices.mock.lastCall![0] as Float32Array;
    for (let i = 0; i < 20; i++) expect(Math.abs(matrices[i * 16 + 12]!)).toBeLessThanOrEqual(0.5);
    run(shards, 5);
    expect(shards.live).toBe(0);
    const idle = node.setInstanceMatrices.mock.calls.length;
    run(shards, 1);
    expect(node.setInstanceMatrices).toHaveBeenCalledTimes(idle);
  });

  it("empties for a new board and stays empty after disposal", () => {
    const { shards } = setup();
    shards.burst(glintBurst("dot", [0, 0.35, 0], "#3f8cff"));
    expect(shards.live).toBe(3);
    shards.clear();
    expect(shards.live).toBe(0);
    shards.dispose();
    expect(shards.burst(glintBurst("dot", [0, 0.35, 0], "#3f8cff"))).toBe(0);
  });

  it("mounts one shard draw and a frame that clears actors passing through a tunnel", () => {
    const { nodes } = buildScene() as { nodes: { name?: string; runtime?: { id?: string } }[] };
    expect(nodes.filter((n) => n.runtime?.id === GLINT_SHARDS_NODE)).toHaveLength(1);
    expect(nodes.filter((n) => n.name?.includes("cabinet frame"))).toHaveLength(2);
    // An echo is drawn at most 0.55 tiles past the outer tile centre (9), and sentries are ACTOR.sentry wide.
    for (const { size, position } of frameBoxes().bodies) {
      if (size[2] < 2 || Math.abs(position![0]) < 1) continue;
      expect(Math.abs(position![0]) - size[0] / 2).toBeGreaterThan(9.55 + ACTOR.sentry / 2);
    }
    expect(FRAME.x).toBeLessThan(12.6);
  });
});
