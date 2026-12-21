/** Gap row 7 (`lighting.radianceCache`): world-space radiance cache feeding indirect light through the voxel path. */
import { describe, expect, it } from "vitest";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem";
import { advancedLightingFeatures, advancedLightingItemBinding } from "../../../packages/rendering/src/lighting/AdvancedLightingBindings";
import { SceneRadianceCache } from "../../../packages/rendering/src/lighting/SceneRadianceCache";
import { SceneRayTracer, traceMeshesFromRenderItems } from "../../../packages/rendering/src/lighting/SceneRayTracer";
import { lightingRadianceCache } from "../../../packages/engine/src/agent-api/nodes/nextGenLighting";
import { createSceneLightingDriver } from "../../../packages/engine/src/agent-api/compiler/sceneLightingDriver";
import { ADVANCED_LIGHTING_PREPARE_FRAME, type AdvancedLightingPrepareFrame } from "../../../packages/engine/src/agent-api/compiler/advancedLightingBridge";
import { sceneLightingDriverNeeded } from "../../../packages/engine/src/agent-api/compiler/sceneLighting";
import { lowerEffectNode } from "../../../packages/engine/src/production-runtime/effects/EffectNodeLowering";
import type { AuraSceneNode } from "../../../packages/engine/src/agent-api/nodes/types";

const traceLight = { kind: "point" as const, color: [1, 1, 1] as const, intensity: 20, position: [0, 2.5, 0] as const, direction: [0, -1, 0] as const, range: 0, spotAngle: 0, penumbra: 0, castsShadow: true };

function room(): RenderItem[] {
  const box = (color: [number, number, number], m: number[]): RenderItem => ({ geometry: Geometry.litCube(1), material: new PBRMaterial({ baseColor: [...color, 1] }), modelMatrix: m });
  return [
    box([0.85, 0.85, 0.85], [4, 0, 0, 0, 0, 0.1, 0, 0, 0, 0, 4, 0, 0, -0.05, 0, 1]),
    box([0.85, 0.05, 0.05], [0.1, 0, 0, 0, 0, 3, 0, 0, 0, 0, 4, 0, -2.05, 1.5, 0, 1]),
    box([0.05, 0.85, 0.05], [0.1, 0, 0, 0, 0, 3, 0, 0, 0, 0, 4, 0, 2.05, 1.5, 0, 1])
  ];
}

describe("lighting.radianceCache node", () => {
  it("is a radiance-cache scene-lighting node", () => {
    const node = lightingRadianceCache({ bounces: 3, budgetMs: 1, gatherRays: 4 }).toJSON() as unknown as { effect: string; userData: { auraRadianceCache: { bounces: number; budgetMs: number; gatherRays: number } } };
    expect(node.effect).toBe("radiance-cache");
    expect(node.userData.auraRadianceCache).toMatchObject({ bounces: 3, budgetMs: 1, gatherRays: 4 });
    expect(lowerEffectNode(node as never)).toMatchObject({ consumer: "scene-lighting" });
    expect(sceneLightingDriverNeeded([node as unknown as AuraSceneNode])).toBe(true);
    expect(() => lightingRadianceCache({ gatherRays: 0 })).toThrow(RangeError);
  });
});

describe("SceneRadianceCache", () => {
  it("voxelizes surfaces and converges to red bounce on the floor next to the red wall", () => {
    const items = room();
    const meshes = traceMeshesFromRenderItems(items);
    const tracer = new SceneRayTracer(meshes);
    const cache = new SceneRadianceCache({ bounds: { min: [-2.4, -0.4, -2.4], max: [2.4, 3.4, 2.4] }, resolution: 16, bounces: 2, gatherRays: 16, hysteresis: 0 });
    cache.rebuild(meshes);
    expect(cache.surfaceCells).toBeGreaterThan(200);
    while (cache.completedPasses < 3) cache.update(tracer, [traceLight], 1e9);
    // The red wall's own radiance is red; the cache volume, sampled from the floor near it, returns red indirect light.
    const wall = cache.radianceAt([-1.99, 1, 0])!;
    expect(wall[0]).toBeGreaterThan(wall[1] * 3);
    const nearRed = cache.volume.sampleIndirect([-1.7, 0.01, 0], [0, 1, 0]);
    const nearGreen = cache.volume.sampleIndirect([1.7, 0.01, 0], [0, 1, 0]);
    expect(nearRed[0]).toBeGreaterThan(nearRed[1] * 1.2);
    expect(nearGreen[1]).toBeGreaterThan(nearGreen[0] * 1.2);
    const data = cache.volume.renderData();
    expect(data.sceneVisibility).toBe(true);
    cache.dispose();
  });

  it("adds energy with each bounce up to the configured count", () => {
    const meshes = traceMeshesFromRenderItems(room());
    const tracer = new SceneRayTracer(meshes);
    const energy = (bounces: 1 | 2 | 3) => {
      const cache = new SceneRadianceCache({ bounds: { min: [-2.4, -0.4, -2.4], max: [2.4, 3.4, 2.4] }, resolution: 16, bounces, gatherRays: 16, hysteresis: 0 });
      cache.rebuild(meshes);
      while (cache.completedPasses < 5) cache.update(tracer, [traceLight], 1e9);
      const floor = cache.radianceAt([0, -0.05, 1.5])!;
      cache.dispose();
      return floor[0] + floor[1] + floor[2];
    };
    const one = energy(1), two = energy(2), three = energy(3);
    expect(two).toBeGreaterThan(one);
    expect(three).toBeGreaterThanOrEqual(two * 0.98);
  });
});

describe("driver", () => {
  it("stamps lit draws with the cache as a voxel indirect source and respects the budget", () => {
    const node = lightingRadianceCache({ bounds: { min: [-2.4, -0.4, -2.4], max: [2.4, 3.4, 2.4] }, budgetMs: 1e6 }).toJSON() as unknown as AuraSceneNode;
    const driver = createSceneLightingDriver({ nodes: [node], tier: "low", eligible: () => true, warn() {} })!;
    const items = room();
    const source = driver.wrapSource({ collectRenderItems: () => items, collectedLights: [traceLight as never] });
    const prepare = (source as never as Record<symbol, AdvancedLightingPrepareFrame>)[ADVANCED_LIGHTING_PREPARE_FRAME];
    const device = new MockRenderDevice();
    const scope = {};
    const out = prepare(items, { device, postScopeId: scope, viewId: "main", frameIndex: 1 }, "before-batching");
    const binding = advancedLightingItemBinding(out[0]!, { device, postScopeId: scope, viewId: "main", frameIndex: 1 })!;
    expect(binding.kind).toBe("voxel");
    expect(advancedLightingFeatures(binding)).toEqual({ "a3d.nativeVoxelIndirect": true });
    // Surface visibility is encoded as a negative cone count.
    expect((binding.uniforms.u_a3dNativeVoxelConfig as Float32Array)[2]).toBeLessThan(0);
    expect(driver.report().radianceCache).toMatchObject({ resolution: 16, stampedDraws: 3 });
    expect(driver.report().radianceCache!.completedPasses).toBeGreaterThanOrEqual(1);
    driver.dispose(); device.dispose();
  });
});
