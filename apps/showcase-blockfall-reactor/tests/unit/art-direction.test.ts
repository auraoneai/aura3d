// Blockfall Reactor art direction: the authored scene passes auditArtDirection
// and writes art/direction.audit.json for the `art-direction` game-check.
import { describe, expect, it } from "vitest";
import { assetManifestLike, auditArtDirection, snapshotForAudit } from "@aura3d/game/art";
import { writeArtDirectionAudit } from "../../../../tools/game-checks/lib/art-direction.mjs";
import direction from "../../art/direction";
import manifest from "../../aura.assets.json";
import { REACTOR_PARTS, buildScene } from "../../src/scene";
import { createOpeningBoard } from "../../src/sim";

describe("blockfall reactor art direction", () => {
  it("the authored reactor scene has no art-direction violations", () => {
    const authored = buildScene(createOpeningBoard()).toJSON() as { nodes: unknown[] };
    const snapshot = snapshotForAudit({ scene: { nodes: authored.nodes } } as never, assetManifestLike(manifest));
    const violations = auditArtDirection(direction, snapshot);
    writeArtDirectionAudit("apps/showcase-blockfall-reactor/art/direction.ts", { direction, snapshot, violations });
    expect(snapshot.hasAmbient).toBe(false);
    expect(snapshot.lights.filter((light) => light.shadow)).toHaveLength(1);
    expect(violations).toEqual([]);
  });

  it("the reactor set is procedural, multi-part and multi-material, with no generated shard meshes", () => {
    const authored = buildScene(createOpeningBoard()).toJSON() as { nodes: unknown[] };
    const snapshot = snapshotForAudit({ scene: { nodes: authored.nodes } } as never, assetManifestLike(manifest));
    expect(snapshot.models).toEqual([]);
    const names: string[] = [];
    const materials = new Set<string>();
    const walk = (nodes: readonly unknown[]) => {
      for (const raw of nodes) {
        const node = raw as { name?: string; material?: { name?: string; color?: string }; children?: unknown[] };
        if (node.name) names.push(node.name);
        if (node.material) materials.add(node.material.name ?? String(node.material.color));
        if (node.children) walk(node.children);
      }
    };
    walk(authored.nodes);
    for (const part of ["housing left body", "coil stack left", "core glass shell", "core ion heart", "control console left", "pylon left beacon", "hold bay frame", "next bay frame", "reactor deck", "bay wall"]) {
      expect(names, part).toContain(part);
    }
    expect(names.filter((n) => n.startsWith("housing left")).length).toBeGreaterThanOrEqual(12);
    expect(materials.size).toBeGreaterThanOrEqual(10);
    expect(REACTOR_PARTS.length).toBeGreaterThanOrEqual(8);
    expect(direction.assets).toEqual([]);
    expect(direction.signatureEffect).toMatch(/Four-line discharge/);
  });
});

describe("reactor set ambient motion (§4.2, §8.1.3: every moving part moves between drops)", () => {
  it("the core turns and its light changes on every 50 ms step, faster when hot, never still", async () => {
    const { coreAmbient, CORE_LIGHT_BASE } = await import("../../src/scene");
    const run = (heat: number) => {
      let a = coreAmbient(0, 0, heat, 0, false, 0);
      let minLightStep = Infinity, minSweep = Infinity, spun = 0;
      for (let i = 0; i < 200; i += 1) {
        const next = coreAmbient(a.phase, a.spin, heat, 0.05, false, a.orbit);
        minLightStep = Math.min(minLightStep, Math.abs(next.light - a.light));
        minSweep = Math.min(minSweep, Math.hypot(next.lightPosition[0] - a.lightPosition[0], next.lightPosition[2] - a.lightPosition[2]));
        spun += (next.spin - a.spin + Math.PI * 2) % (Math.PI * 2);
        a = next;
        expect(a.light).toBeGreaterThan(CORE_LIGHT_BASE * 0.6);
        expect(a.light).toBeLessThan(CORE_LIGHT_BASE * 1.4);
      }
      return { minLightStep, minSweep, spun };
    };
    const cold = run(0), hot = run(1);
    expect(cold.minLightStep).toBeGreaterThan(0);
    expect(cold.minSweep).toBeGreaterThan(0.08); // the beacon sweep moves the light every 50 ms step
    expect(hot.spun).toBeGreaterThan(cold.spun);
    // Paused (dt 0) holds still; reduced motion is slower than normal.
    const held = coreAmbient(0.3, 1, 0.5, 0, false);
    expect(held.phase).toBeCloseTo(0.3, 9);
    expect(coreAmbient(0, 0, 0, 1, true).spin).toBeLessThan(coreAmbient(0, 0, 0, 1, false).spin);
  });
});
