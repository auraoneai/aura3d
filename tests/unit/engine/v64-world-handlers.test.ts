import { describe, expect, it } from "vitest";
import type { CollectedLight, RenderItem } from "@aura3d/rendering";
import { InstancedPBRMaterial, PBRMaterial } from "@aura3d/rendering";
import {
  ensureV64WorldHandlers,
  isKnownNodeKind,
  nodeHandlers,
  resolveNodeHandler
} from "../../../packages/engine/src/agent-api/compiler/handlers.js";
import { V64_WORLD_NODE_KINDS } from "../../../packages/engine/src/agent-api/compiler/v64WorldHandlers.js";
import type {
  AuraCompiledFeature,
  RenderSourceContributions,
  SceneCompileContext
} from "../../../packages/engine/src/contracts/compiler.js";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags.js";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene.js";
import { world } from "../../../packages/engine/src/agent-api/world/index.js";
import { prefabsNeonSign } from "../../../packages/engine/src/agent-api/world/urbanSystems.js";
import { effectsLightning } from "../../../packages/engine/src/agent-api/world/weatherSystems.js";

function createTestCompileContext(): SceneCompileContext {
  const flags = resolveQrFlags({ env: {} });
  return {
    renderer: undefined,
    assets: undefined,
    quality: { tier: "high" },
    strict: true,
    flags,
    degrade(d) {
      throw new Error(`Unexpected degradation: ${d.code}: ${d.message}`);
    }
  };
}

interface CapturedContributions {
  readonly items: RenderItem[];
  readonly lights: CollectedLight[];
  readonly features: Set<AuraCompiledFeature>;
  readonly out: RenderSourceContributions;
}

function createCapture(): CapturedContributions {
  const items: RenderItem[] = [];
  const lights: CollectedLight[] = [];
  const features = new Set<AuraCompiledFeature>();
  const out: RenderSourceContributions = {
    addItems(list) {
      items.push(...(list as readonly RenderItem[]));
    },
    addLights(list) {
      lights.push(...(list as readonly CollectedLight[]));
    },
    set() {},
    feature(f) {
      features.add(f);
    }
  };
  return { items, lights, features, out };
}

function assertValidRenderItems(items: readonly RenderItem[], label: string): void {
  expect(items.length, `${label}: expected >= 1 RenderItem`).toBeGreaterThan(0);
  for (const item of items) {
    expect(item.geometry, `${label}: missing geometry`).toBeDefined();
    expect(item.geometry.vertexBuffer.vertexCount, `${label}: empty vertexBuffer`).toBeGreaterThan(0);
    expect(item.geometry.indexBuffer?.count ?? 0, `${label}: empty indexBuffer`).toBeGreaterThan(0);
    expect(item.material, `${label}: missing material`).toBeDefined();
    expect(
      item.material instanceof PBRMaterial || item.material instanceof InstancedPBRMaterial,
      `${label}: expected native PBRMaterial or InstancedPBRMaterial`
    ).toBe(true);
    if (item.modelMatrix) {
      expect(item.modelMatrix.length, `${label}: invalid modelMatrix length`).toBe(16);
      for (let i = 0; i < 16; i += 1) {
        expect(Number.isFinite(item.modelMatrix[i]), `${label}: non-finite modelMatrix[${i}]`).toBe(true);
      }
    }
    if (item.instanceTransforms) {
      expect(item.material instanceof InstancedPBRMaterial, `${label}: instanced item must use InstancedPBRMaterial`).toBe(true);
      expect(item.instanceTransforms.length % 16, `${label}: instanceTransforms must be multiple of 16`).toBe(0);
      expect(item.instanceTransforms.length, `${label}: empty instanceTransforms`).toBeGreaterThan(0);
      for (let i = 0; i < item.instanceTransforms.length; i += 1) {
        expect(Number.isFinite(item.instanceTransforms[i]), `${label}: non-finite instanceTransforms[${i}]`).toBe(true);
      }
      if (item.instanceColors) {
        const count = item.instanceTransforms.length / 16;
        expect(item.instanceColors.length, `${label}: instanceColors length mismatch`).toBe(count * 4);
        for (let i = 0; i < item.instanceColors.length; i += 1) {
          expect(Number.isFinite(item.instanceColors[i]), `${label}: non-finite instanceColors[${i}]`).toBe(true);
        }
      }
    }
  }
}

describe("6.4.2 v64WorldHandlers — C-36 Scene-Compiler Bridge", () => {
  it("registers active non-bridge handlers for all 11 builders (+ pcg alias) in nodeHandlers", () => {
    const flags = resolveQrFlags({ env: {} });
    const expectedKinds = [
      "living-flock",
      "living-fireflies",
      "living-leaves",
      "living-understory",
      "living-crowd",
      "flowerMeadow",
      "neon-sign",
      "branchingLightning",
      "snowCover",
      "aeolianSurface",
      "pcg-biome-graph",
      "pcg"
    ] as const;

    expect([...V64_WORLD_NODE_KINDS].sort()).toEqual([...expectedKinds].sort());
    for (const kind of expectedKinds) {
      expect(isKnownNodeKind(kind), `${kind}: not in isKnownNodeKind`).toBe(true);
      expect(nodeHandlers[kind], `${kind}: missing from nodeHandlers`).toBeDefined();
      const resolved = resolveNodeHandler(kind, flags);
      expect(resolved, `${kind}: resolveNodeHandler returned undefined`).toBeDefined();
      expect(resolved!.kind).toBe(kind);
      // Must NOT be "prd15" default bridge marker so compileScene executes compile() and update().
      expect(resolved!.owner).not.toBe("prd15");
      expect(typeof resolved!.compile).toBe("function");
      expect(typeof resolved!.update).toBe("function");
      expect(typeof resolved!.dispose).toBe("function");
    }
  });

  it("compiles, updates, animates, and disposes every 6.4.0 declarative builder into real GPU geometry", async () => {
    await ensureV64WorldHandlers();
    const ctx = createTestCompileContext();
    const cases: readonly { readonly name: string; readonly node: { readonly kind: string; readonly id?: string; readonly options?: unknown } }[] = [
      { name: "world.flock (birds)", node: world.flock({ preset: "birds", count: 48, bounds: [14, 8, 14] }).position(0, 6, 0).toJSON() },
      { name: "world.flock (fish-school)", node: world.flock({ preset: "fish-school", count: 32 }).toJSON() },
      { name: "world.flock (butterflies)", node: world.flock({ preset: "butterflies", count: 24 }).toJSON() },
      { name: "world.fireflies", node: world.fireflies({ count: 64, color: "#c8ff4d", syncPulse: 2.2 }).toJSON() },
      { name: "world.leaves (sakura)", node: world.leaves({ preset: "sakura", count: 80 }).toJSON() },
      { name: "world.leaves (autumn)", node: world.leaves({ preset: "autumn", count: 80 }).toJSON() },
      { name: "world.understory", node: world.understory({ ferns: 40, shrubs: 20, hangingIvy: true, ivyTendrils: 12 }).toJSON() },
      { name: "world.crowd", node: world.crowd({ count: 64, excitement: 0.8 }).toJSON() },
      { name: "world.flowerMeadow", node: world.flowerMeadow({ budget: 100_000, species: 6, windStrength: 1.0 }).toJSON() },
      { name: "prefabs.neonSign", node: prefabsNeonSign({ text: "OPEN 24H", color: "#ff2a85", flicker: "buzz", emissive: 4.5, tubeLight: true }).position(0, 3, -4).toJSON() },
      { name: "effects.lightning", node: effectsLightning({ from: [0, 18, 0], to: [1.5, 0, -1], branches: 6, groundDecal: true }).toJSON() },
      { name: "world.snowCover", node: world.snowCover({ amount: 0.85, sparkle: 0.9, span: 28 }).toJSON() },
      { name: "world.aeolianSurface (sand)", node: world.aeolianSurface({ biome: "sand", glints: true, gusts: 0.7 }).toJSON() },
      { name: "world.aeolianSurface (snow)", node: world.aeolianSurface({ biome: "snow", glints: true }).toJSON() },
      {
        name: "world.pcg (declarative biomes)",
        node: world.pcg({
          seed: 42,
          bounds: { minX: -24, minZ: -24, maxX: 24, maxZ: 24 },
          biomes: [
            { id: "forest", asset: "pine_tree", minDistance: 6, density: 0.05 },
            { id: "rocks", asset: "mossy_boulder", minDistance: 5, density: 0.04 }
          ]
        }).toJSON()
      },
      {
        name: "raw pcg alias node",
        node: {
          kind: "pcg",
          id: "pcg-alias-1",
          options: { bounds: { minX: -16, minZ: -16, maxX: 16, maxZ: 16 }, seed: 7 }
        }
      }
    ];

    for (const entry of cases) {
      const handler = resolveNodeHandler(entry.node.kind, ctx.flags)!;
      const compileCap = createCapture();
      handler.compile(entry.node, ctx, compileCap.out);
      expect(compileCap.features.size, `${entry.name}: should declare a compiled feature`).toBeGreaterThan(0);

      const frame0 = createCapture();
      handler.update!(entry.node, undefined, ctx, frame0.out, 0);
      assertValidRenderItems(frame0.items, `${entry.name} @ t=0`);

      const frame1 = createCapture();
      handler.update!(entry.node, undefined, ctx, frame1.out, 500);
      assertValidRenderItems(frame1.items, `${entry.name} @ t=500ms`);

      handler.dispose!(entry.node);
    }
  });

  it("clamps oversized flock counts safely to <= 256 and advances animated boid transforms in real time", () => {
    const ctx = createTestCompileContext();
    const node = world.flock({ preset: "birds", count: 5000, bounds: [18, 10, 18] }).toJSON();
    const handler = resolveNodeHandler(node.kind, ctx.flags)!;
    handler.compile(node, ctx, createCapture().out);

    const frame0 = createCapture();
    handler.update!(node, undefined, ctx, frame0.out, 0);
    const t0 = Float32Array.from(frame0.items[0]!.instanceTransforms as Float32Array);
    expect(t0.length / 16).toBe(256);

    const frame1 = createCapture();
    handler.update!(node, undefined, ctx, frame1.out, 40);
    const t1 = frame1.items[0]!.instanceTransforms as Float32Array;
    let maxDelta = 0;
    for (let i = 0; i < t0.length; i += 1) {
      maxDelta = Math.max(maxDelta, Math.abs(t1[i]! - t0[i]!));
    }
    expect(maxDelta).toBeGreaterThan(1e-4);
    handler.dispose!(node);
  });

  it("gives HDR emissive intensity and point lights for fireflies, neon-sign, and branchingLightning", () => {
    const ctx = createTestCompileContext();

    // Fireflies: HDR emissive >= 2.6
    const ffNode = world.fireflies({ count: 32 }).toJSON();
    const ffHandler = resolveNodeHandler(ffNode.kind, ctx.flags)!;
    ffHandler.compile(ffNode, ctx, createCapture().out);
    const ffFrame = createCapture();
    ffHandler.update!(ffNode, undefined, ctx, ffFrame.out, 0);
    const ffMat = ffFrame.items[0]!.material as InstancedPBRMaterial;
    expect(ffMat.getParameter("u_emissiveStrength")).toBeGreaterThanOrEqual(2.6);
    ffHandler.dispose!(ffNode);

    // Neon sign: tubes + backing + subtle point light + HDR emissive >= 2.4
    const neonNode = prefabsNeonSign({ text: "CYBER", color: "#00f0ff", emissive: 3.2, tubeLight: true }).toJSON();
    const neonHandler = resolveNodeHandler(neonNode.kind, ctx.flags)!;
    neonHandler.compile(neonNode, ctx, createCapture().out);
    const neonFrame = createCapture();
    neonHandler.update!(neonNode, undefined, ctx, neonFrame.out, 0);
    expect(neonFrame.items.length).toBe(2); // backing + tubes
    const tubeMat = neonFrame.items.find((i) => i.label?.endsWith(".tubes"))!.material as PBRMaterial;
    expect(tubeMat.getParameter("u_emissiveStrength")).toBeGreaterThanOrEqual(2.4);
    expect(neonFrame.lights.length).toBe(1);
    expect(neonFrame.lights[0]!.kind).toBe("point");
    neonHandler.dispose!(neonNode);

    // Branching lightning: ribbon + scorch + flash light + HDR emissive >= 2.4
    const boltNode = effectsLightning({ from: [0, 20, 0], to: [1, 0, 0], branches: 5, groundDecal: true }).toJSON();
    const boltHandler = resolveNodeHandler(boltNode.kind, ctx.flags)!;
    boltHandler.compile(boltNode, ctx, createCapture().out);
    const boltFrame = createCapture();
    boltHandler.update!(boltNode, undefined, ctx, boltFrame.out, 0);
    expect(boltFrame.items.length).toBe(3); // bolt + scorch disc + its ember
    const boltMat = boltFrame.items[0]!.material as PBRMaterial;
    expect(boltMat.getParameter("u_emissiveStrength")).toBeGreaterThanOrEqual(2.4);
    expect(boltFrame.lights.length).toBe(1);
    boltHandler.dispose!(boltNode);
  });

  it("unwraps all 11 declarative builders cleanly via scene().add(...)", () => {
    const built = scene()
      .add(world.flock({ count: 16 }))
      .add(world.fireflies({ count: 16 }))
      .add(world.leaves({ count: 20 }))
      .add(world.understory({ ferns: 10, shrubs: 6 }))
      .add(world.crowd({ count: 16 }))
      .add(world.flowerMeadow({ budget: 10_000, species: 4 }))
      .add(prefabsNeonSign({ text: "HI" }))
      .add(effectsLightning({ from: [0, 12, 0], to: [0, 0, 0] }))
      .add(world.snowCover({ amount: 0.7 }))
      .add(world.aeolianSurface({ biome: "sand" }))
      .add(world.pcg({ bounds: { minX: -12, minZ: -12, maxX: 12, maxZ: 12 } }))
      .toJSON();

    const kinds = built.nodes.map((n) => (n as { readonly kind: string }).kind);
    expect(kinds).toEqual([
      "living-flock",
      "living-fireflies",
      "living-leaves",
      "living-understory",
      "living-crowd",
      "flowerMeadow",
      "neon-sign",
      "branchingLightning",
      "snowCover",
      "aeolianSurface",
      "pcg-biome-graph"
    ]);
  });
});
