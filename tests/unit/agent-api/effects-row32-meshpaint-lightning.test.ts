/**
 * Audit row 32 — `effects.meshPaint` paint is visible (live paint texture + addable overlay node) and
 * `effects.lightning` / `world.lightning` nodes compile to real render items through the branchingLightning handler.
 */
import { describe, expect, it } from "vitest";
import type { CollectedLight, RenderItem } from "@aura3d/rendering";
import { effectsMeshPaint } from "../../../packages/engine/src/agent-api/packs/gpuDecalsAndPaint";
import { primitives } from "../../../packages/engine/src/agent-api/nodes/primitives";
import { auraTextureRefTexture } from "../../../packages/engine/src/agent-api/nodes/texture";
import { ensureV64WorldHandlers, resolveNodeHandler } from "../../../packages/engine/src/agent-api/compiler/handlers";
import type { RenderSourceContributions, SceneCompileContext } from "../../../packages/engine/src/contracts/compiler";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { world } from "../../../packages/engine/src/agent-api/world/index";
import { effectsLightning } from "../../../packages/engine/src/agent-api/world/weatherSystems";

describe("effects.meshPaint makes paint visible", () => {
  it("re-uploads its RGBA8 paint texture after splat and clear, rows addressed like sampleAtUv", () => {
    const paint = effectsMeshPaint(primitives.plane().scale([2, 1, 2]), { resolution: 512 });
    const backing = auraTextureRefTexture(paint.texture)!;
    expect(backing).not.toBeNull();
    const size = paint.surface.shadowResolution;
    expect([backing.width, backing.height]).toEqual([size, size]);
    // Simulate the device acknowledging the initial upload, so the next mark is observable.
    backing.needsUpdate = false;
    const bytes = paint.surface.writeAlbedoCoverage();
    expect(bytes.every((b) => b === 0)).toBe(true);

    paint.splat([0.5, 0, -0.5], [0, 1, 0], { kind: "paint", radius: 0.3, color: "#ff0000", hardness: 1 });
    expect(backing.needsUpdate).toBe(true);
    const after = paint.surface.writeAlbedoCoverage();
    let painted = 0;
    for (let i = 3; i < after.length; i += 4) if (after[i]! > 0) painted += 1;
    expect(painted).toBeGreaterThan(0);
    // The plane maps x → u and -z → v: (0.5, -0.5) on a 2 m plane is uv (0.75, 0.75).
    const sample = paint.sampleAtUv(0.75, 0.75);
    expect(sample.coverage).toBeGreaterThan(0.5);
    const tx = Math.floor(0.75 * size), ty = Math.floor(0.75 * size);
    const o = (ty * size + tx) * 4;
    expect(after[o + 3]! / 255).toBeCloseTo(sample.coverage, 2);
    expect(after[o]!).toBeGreaterThan(200);
    expect(after[o + 1]!).toBeLessThan(40);

    backing.needsUpdate = false;
    paint.clear();
    expect(backing.needsUpdate).toBe(true);
    expect(paint.surface.writeAlbedoCoverage().every((b) => b === 0)).toBe(true);
  });

  it("toNode() is an addable transparent overlay mesh sampling the paint texture", () => {
    const paint = effectsMeshPaint(primitives.plane().scale([2, 1, 2]));
    const node = paint.toNode({ offset: 0.01, roughness: 0.4 }).toJSON();
    expect(node.kind).toBe("primitive");
    expect(node.primitive).toBe("custom");
    expect(node.material?.texture).toBe(paint.texture);
    expect(node.material?.alphaMode).toBe("blend");
    expect(node.material?.depthWrite).toBe(false);
    expect(node.material?.roughness).toBe(0.4);
    const geometry = node.geometry as unknown as { positions: Float32Array; uvs: Float32Array };
    // Lifted along the +Y normal by the offset.
    expect(geometry.positions[1]).toBeCloseTo(0.01, 6);
    expect(geometry.uvs.length / 2).toBe(geometry.positions.length / 3);
  });
});

function captureOut(items: RenderItem[], lights: CollectedLight[]): RenderSourceContributions {
  return {
    addItems: (list) => { items.push(...(list as readonly RenderItem[])); },
    addLights: (list) => { lights.push(...(list as readonly CollectedLight[])); },
    set() {},
    feature() {}
  };
}

describe("effects.lightning / world.lightning", () => {
  it("world.lightning is the same builder as effects.lightning", () => {
    expect(world.lightning).toBe(effectsLightning);
  });

  it("the node compiles to bolt geometry and a flash light", async () => {
    await ensureV64WorldHandlers();
    const ctx: SceneCompileContext = {
      renderer: undefined, assets: undefined, quality: { tier: "high" }, strict: true,
      flags: resolveQrFlags({ env: {} }),
      degrade(d) { throw new Error(`${d.code}: ${d.message}`); }
    };
    const node = world.lightning({ from: [0, 12, 0], to: [1, 0, -1], branches: 4, groundDecal: true }).toJSON();
    expect(node.kind).toBe("branchingLightning");
    const handler = resolveNodeHandler(node.kind, ctx.flags)!;
    expect(handler.owner).not.toBe("prd15");
    handler.compile(node as never, ctx, captureOut([], []));
    const items: RenderItem[] = [];
    const lights: CollectedLight[] = [];
    handler.update!(node as never, undefined, ctx, captureOut(items, lights), 120);
    expect(items.length).toBeGreaterThanOrEqual(2); // bolt ribbon + ground scorch
    expect(items[0]!.geometry.vertexBuffer.vertexCount).toBeGreaterThan(0);
    expect(lights.length).toBeGreaterThan(0);
    handler.dispose!(node as never);
  });
});
