import { describe, expect, it, vi } from "vitest";
import { buildSceneKitWithGames } from "../../../packages/engine/src/agent-api/sceneKitDiagnosticsCore";
import { prefabs } from "../../../packages/engine/src/agent-api/nodes/prefabs/index";
import { games } from "../../../packages/engine/src/agent-api/nodes/games";
import { defineAuraAssets, sceneKits } from "@aura3d/engine";

// L-K scene-kit receipts (PRD beat-three.js WP-K.2): a kit built with its own defaults must not
// report a problem against itself, otherwise the kit can never be promoted past "partial".
describe("scene kit default diagnostics", () => {
  const kitIds = ["physicsPlayground", "particleFountain", "solarSystem", "neonTunnel", "dataViz", "miniGolf", "materialLab", "cityBlock", "humanoidWalk"] as const;

  for (const id of kitIds) {
    it(`sceneKits.${id}() reports no problems on its defaults`, () => {
      const kit = sceneKits[id]();
      expect(kit.diagnostics.problems).toEqual([]);
      expect(kit.diagnostics.structuralScore).toBe(5);
    });
  }

  it("scores a typed product viewer with its default stage", () => {
    const assets = defineAuraAssets({
      robot: { type: "model", format: "glb", url: "/robot.glb", bounds: [1, 2, 1], hash: "sha256-test" }
    } as const);
    const { diagnostics } = sceneKits.productViewer(assets.robot);
    expect(diagnostics.problems).toEqual([]);
    expect(diagnostics.structuralScore).toBe(5);
  });

  it.each([[1, 18], [25, 25], [100, 64]])("reports actual dynamic bodies for a requested population of %i", (cubes, expected) => {
    const kit = buildSceneKitWithGames(games, "physicsPlayground", { cubes });
    expect(kit.structuralScore).toBe(5);
    expect(kit.evidence[0]).toBe(`${expected} cube physics playground`);
  });

  it("deducts for missing dynamic and static colliders even with the same visible geometry", () => {
    const nodes = prefabs.physicsPlayground();
    const prefab = vi.spyOn(prefabs, "physicsPlayground").mockReturnValue(nodes.map(node =>
      node.kind === "primitive" && (node.physics?.shape === "plane" || node.name?.endsWith("cube 50"))
        ? { ...node, physics: undefined } : node));
    try {
      const diagnostics = sceneKits.physicsPlayground().diagnostics;
      expect(diagnostics.structuralScore).toBe(3);
      expect(diagnostics.problems).toEqual(["expected 50 dynamic cubes, found 49", expect.stringContaining("floor")]);
    } finally {
      prefab.mockRestore();
    }
  });

  it("rejects an unstepped replay, stale ball position, missing cup sensor and stale HUD independently", () => {
    const state = games.createMiniGolfState();
    const kit = buildSceneKitWithGames({
      createMiniGolfState: () => ({
        ...state,
        step: steps => ({ ...state.step(steps), replayFrame: 0, score: 42, ballPosition: [100, 0, 0] }),
        nodes: () => state.nodes().filter(node => node.kind !== "primitive" || !node.physics?.sensor)
      })
    }, "miniGolf", {});
    expect(kit.structuralScore).toBe(1);
    expect(kit.problems).toEqual([
      expect.stringContaining("replay"), expect.stringContaining("dynamic ball"),
      expect.stringContaining("cup sensor"), expect.stringContaining("score HUD")
    ]);
  });
});
