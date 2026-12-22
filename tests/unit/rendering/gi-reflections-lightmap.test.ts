/** Gap row 7 (`lighting.bakeLightMap`): UV2 atlas from buildUVAtlas, ray-cast progressive bake, runtime lightmap. */
import { describe, expect, it } from "vitest";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem";
import { advancedLightingFeatures, advancedLightingItemBinding } from "../../../packages/rendering/src/lighting/AdvancedLightingBindings";

import { SceneRayTracer, gatherIndirectIrradiance, traceMeshesFromRenderItems } from "../../../packages/rendering/src/lighting/SceneRayTracer";
import { lightingBakeLightMap } from "../../../packages/engine/src/agent-api/packs/nextGenLighting";
import { createSceneLightingDriver } from "../../../packages/engine/src/agent-api/compiler/sceneLightingDriver";
import { lightmapIneligibility, prepareLightmapTarget } from "../../../packages/engine/src/agent-api/compiler/sceneLightmaps";
import { ADVANCED_LIGHTING_PREPARE_FRAME, withAdvancedLightingOrigin, type AdvancedLightingPrepareFrame } from "../../../packages/engine/src/agent-api/compiler/advancedLightingBridge";
import { sceneLightingDriverNeeded } from "../../../packages/engine/src/agent-api/compiler/sceneLighting";
import { lowerEffectNode } from "../../../packages/engine/src/production-runtime/effects/EffectNodeLowering";
import type { AuraSceneNode } from "../../../packages/engine/src/agent-api/nodes/types";

const light = { kind: "point", color: [1, 1, 1], intensity: 20, position: [0, 2.5, 0], direction: [0, -1, 0], range: 0, spotAngle: 0, penumbra: 0, castsShadow: true } as never;

function cornell(): { floor: RenderItem; items: RenderItem[] } {
  const box = (name: string, color: [number, number, number], m: number[]) =>
    withAdvancedLightingOrigin({ geometry: Geometry.litCube(1), material: new PBRMaterial({ baseColor: [...color, 1] }), modelMatrix: m } as RenderItem, { name });
  const floor = withAdvancedLightingOrigin({ geometry: Geometry.litPlane({ widthSegments: 4, heightSegments: 4 }), material: new PBRMaterial({ baseColor: [0.85, 0.85, 0.85, 1] }),
    modelMatrix: [4, 0, 0, 0, 0, 1, 0, 0, 0, 0, 4, 0, 0, 0, 0, 1] } as RenderItem, { name: "floor" });
  return { floor, items: [
    floor,
    box("red-wall", [0.85, 0.05, 0.05], [0.1, 0, 0, 0, 0, 3, 0, 0, 0, 0, 4, 0, -2.05, 1.5, 0, 1]),
    box("green-wall", [0.05, 0.85, 0.05], [0.1, 0, 0, 0, 0, 3, 0, 0, 0, 0, 4, 0, 2.05, 1.5, 0, 1])
  ] };
}

describe("lighting.bakeLightMap node", () => {
  it("is a lightmap-bake scene-lighting node with validated options", () => {
    const node = lightingBakeLightMap({ targets: ["floor"], resolution: 32, samples: 16, budgetMs: 2 }).toJSON() as unknown as { effect: string; userData: { auraLightMapBake: { targets: string[]; budgetMs: number } } };
    expect(node.effect).toBe("lightmap-bake");
    expect(node.userData.auraLightMapBake).toMatchObject({ targets: ["floor"], budgetMs: 2 });
    expect(lowerEffectNode(node as never)).toMatchObject({ consumer: "scene-lighting" });
    expect(sceneLightingDriverNeeded([node as unknown as AuraSceneNode])).toBe(true);
    expect(() => lightingBakeLightMap({ budgetMs: 0 })).toThrow(RangeError);
    expect(() => lightingBakeLightMap({ targets: [""] })).toThrow(RangeError);
  });
});

describe("lightmap target preparation", () => {
  it("builds a uv1 atlas with buildUVAtlas and keeps every source attribute", () => {
    const item: RenderItem = { geometry: Geometry.litCube(1), material: new PBRMaterial({}), modelMatrix: [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 1, 0, 0, 1] };
    expect(lightmapIneligibility(item)).toBeNull();
    expect(lightmapIneligibility({ ...item, instanceTransforms: new Float32Array(32), instanceCount: 2 })).toBe("instanced");
    const prepared = prepareLightmapTarget(item, 64);
    const format = prepared.geometry.vertexBuffer.format;
    expect(format.hasAttribute("uv1")).toBe(true);
    expect(format.getAttribute("uv1").shaderLocation).toBe(7);
    for (const semantic of item.geometry.vertexBuffer.format.attributes.map((a) => a.semantic)) expect(format.hasAttribute(semantic)).toBe(true);
    expect(prepared.atlas.charts.length).toBeGreaterThanOrEqual(6);
    for (const uv of prepared.uvs) { expect(uv).toBeGreaterThanOrEqual(0); expect(uv).toBeLessThanOrEqual(1); }
    // World space: the 1 m cube scaled by 2 and moved +1 on x spans x in [0, 2].
    const xs = Array.from({ length: prepared.positions.length / 3 }, (_, i) => prepared.positions[i * 3]!);
    expect(Math.min(...xs)).toBeCloseTo(0); expect(Math.max(...xs)).toBeCloseTo(2);
  });
});

describe("ray-cast indirect gather", () => {
  it("returns red bounce next to a red wall and white-ish in the middle", () => {
    const { items } = cornell();
    const tracer = new SceneRayTracer(traceMeshesFromRenderItems(items));
    const lights = [{ kind: "point" as const, color: [1, 1, 1] as const, intensity: 20, position: [0, 2.5, 0] as const, direction: [0, -1, 0] as const, range: 0, spotAngle: 0, penumbra: 0, castsShadow: true }];
    const nearRed = gatherIndirectIrradiance(tracer, lights, [-1.8, 0, 0], [0, 1, 0], 256, [0, 0, 0], 20, 1);
    const nearGreen = gatherIndirectIrradiance(tracer, lights, [1.8, 0, 0], [0, 1, 0], 256, [0, 0, 0], 20, 2);
    expect(nearRed[0]).toBeGreaterThan(nearRed[1] * 2);
    expect(nearGreen[1]).toBeGreaterThan(nearGreen[0] * 2);
  });
});

describe("scene-lighting driver bakes and applies lightmaps", () => {
  it("applies a quick pass, then the full pass, as an add-indirect uv1 lightmap on rebuilt geometry", () => {
    const node = lightingBakeLightMap({ targets: ["floor"], resolution: 16, samples: 16, budgetMs: 1e6 }).toJSON() as unknown as AuraSceneNode;
    const warnings: string[] = [];
    const driver = createSceneLightingDriver({ nodes: [node], tier: "high", eligible: () => true, warn: (m) => warnings.push(m) })!;
    const { floor, items } = cornell();
    const source = driver.wrapSource({ collectRenderItems: () => items, collectedLights: [light] });
    const prepare = (source as never as Record<symbol, AdvancedLightingPrepareFrame>)[ADVANCED_LIGHTING_PREPARE_FRAME];
    const device = new MockRenderDevice();
    const scope = {};
    const frame = (frameIndex: number) => ({ device, postScopeId: scope, viewId: "main", frameIndex });
    let out = prepare(items, frame(1), "before-batching");
    expect(driver.report().lightmaps[0]).toMatchObject({ name: "floor", state: "refining", samples: 8 });
    let binding = advancedLightingItemBinding(out[0]!, frame(1))!;
    expect(binding.kind).toBe("lightmap");
    expect(advancedLightingFeatures(binding)).toEqual({ "a3d.nativeBakedLightmap": "add-indirect", "a3d.nativeLightmapUv": 1 });
    expect(out[0]!.geometry).not.toBe(floor.geometry);
    expect(out[0]!.geometry.vertexBuffer.format.hasAttribute("uv1")).toBe(true);
    // Walls are not targets: unstamped (no DDGI node in this scene).
    expect(advancedLightingItemBinding(out[1]!, frame(1))).toBeNull();
    out = prepare(items, frame(2), "before-batching");
    expect(driver.report().lightmaps[0]).toMatchObject({ state: "complete", samples: 16 });
    binding = advancedLightingItemBinding(out[0]!, frame(2))!;
    const texture = (binding.uniforms.u_a3dNativeLightmapTexture as { texture: { getMipLevel(i: number): { data: Float32Array; width: number }; width: number; height: number } }).texture;
    const level = texture.getMipLevel(0);
    let covered = 0, energy = 0;
    for (let i = 0; i < level.data.length; i += 4) if (level.data[i + 3] === 1) { covered += 1; energy += level.data[i]! + level.data[i + 1]! + level.data[i + 2]!; }
    expect(covered).toBeGreaterThan(texture.width * texture.height * 0.2);
    expect(energy / covered).toBeGreaterThan(0.01);
    expect(warnings).toEqual([]);
    driver.dispose(); device.dispose();
  });

  it("bakes red into the floor texels near the red wall", () => {
    const node = lightingBakeLightMap({ targets: ["floor"], resolution: 32, samples: 64, budgetMs: 1e6 }).toJSON() as unknown as AuraSceneNode;
    const driver = createSceneLightingDriver({ nodes: [node], tier: "high", eligible: () => true, warn() {} })!;
    const { items } = cornell();
    const source = driver.wrapSource({ collectRenderItems: () => items, collectedLights: [light] });
    const prepare = (source as never as Record<symbol, AdvancedLightingPrepareFrame>)[ADVANCED_LIGHTING_PREPARE_FRAME];
    const device = new MockRenderDevice();
    const scope = {};
    prepare(items, { device, postScopeId: scope, viewId: "main", frameIndex: 1 }, "before-batching");
    const out = prepare(items, { device, postScopeId: scope, viewId: "main", frameIndex: 2 }, "before-batching");
    const geometry = out[0]!.geometry;
    const texture = (advancedLightingItemBinding(out[0]!, { device, postScopeId: scope, viewId: "main", frameIndex: 2 })!
      .uniforms.u_a3dNativeLightmapTexture as { texture: { width: number; height: number; getMipLevel(i: number): { data: Float32Array } } }).texture;
    const data = texture.getMipLevel(0).data;
    // Sample the map at the uv1 of the floor vertex nearest each wall.
    const vb = geometry.vertexBuffer;
    const at = (targetX: number) => {
      let best = 0, bestDistance = Infinity;
      for (let v = 0; v < vb.vertexCount; v += 1) {
        const p = vb.getDecodedAttribute(v, "position");
        const d = Math.abs(p[0]! * 4 - targetX) + Math.abs(p[2]! * 4);
        if (d < bestDistance) { bestDistance = d; best = v; }
      }
      const [u, w] = vb.getDecodedAttribute(best, "uv1");
      // Inset toward the chart interior to avoid gutter texels.
      const x = Math.min(texture.width - 1, Math.max(0, Math.floor(u! * texture.width) + (targetX < 0 ? 2 : -2)));
      const y = Math.min(texture.height - 1, Math.max(0, Math.floor(w! * texture.height)));
      const o = (y * texture.width + x) * 4;
      return [data[o]!, data[o + 1]!, data[o + 2]!];
    };
    const left = at(-2), right = at(2);
    expect(left[0]).toBeGreaterThan(left[1]!);
    expect(right[1]).toBeGreaterThan(right[0]!);
    driver.dispose(); device.dispose();
  });
});

describe("lightmap relight", () => {
  it("restarts the bake after a light move once the scene settles, keeping the old map applied meanwhile", () => {
    const node = lightingBakeLightMap({ targets: ["floor"], resolution: 16, samples: 8, budgetMs: 1e6 }).toJSON() as unknown as AuraSceneNode;
    const driver = createSceneLightingDriver({ nodes: [node], tier: "high", eligible: () => true, warn() {} })!;
    const { items } = cornell();
    const device = new MockRenderDevice();
    const scope = {};
    let lightX = 0;
    const run = (frameIndex: number) => {
      const lamp = { ...(light as object), position: [lightX, 2.5, 0] } as never;
      const source = driver.wrapSource({ collectRenderItems: () => items, collectedLights: [lamp] });
      const prepare = (source as never as Record<symbol, AdvancedLightingPrepareFrame>)[ADVANCED_LIGHTING_PREPARE_FRAME];
      return prepare(items, { device, postScopeId: scope, viewId: "main", frameIndex }, "before-batching");
    };
    const textureAt = (out: readonly RenderItem[], frameIndex: number) =>
      (advancedLightingItemBinding(out[0]!, { device, postScopeId: scope, viewId: "main", frameIndex })!.uniforms.u_a3dNativeLightmapTexture as { texture: object }).texture;
    const first = textureAt(run(1), 1);
    expect(driver.report().lightmaps[0]).toMatchObject({ state: "complete", samples: 8 });
    lightX = 1.5;
    // Still moving: the old map stays applied.
    expect(textureAt(run(2), 2)).toBe(first);
    for (let f = 3; f <= 11; f += 1) expect(textureAt(run(f), f)).toBe(first);
    // Settled for 10 frames: the bake reruns and a new map replaces the old one.
    const rebaked = textureAt(run(12), 12);
    expect(rebaked).not.toBe(first);
    expect(driver.report().lightmaps[0]).toMatchObject({ state: "complete", samples: 8 });
    driver.dispose(); device.dispose();
  });
});

describe("lightmap denoise", () => {
  it("removes grain, keeps the mean and a light edge, and refills the chart padding", async () => {
    const { denoiseLightmap } = await import("../../../packages/engine/src/agent-api/compiler/sceneLightmaps");
    const size = 32, atlas = { width: size, height: size, gutter: 1, texelDensity: 1, charts: [{ x: 1, y: 1, width: 30, height: 30, triangles: [0] }] };
    const pixels = new Float32Array(size * size * 3), coverage = new Uint8Array(size * size);
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
      const i = y * size + x, inside = x > 0 && y > 0 && x < 31 && y < 31;
      coverage[i] = inside ? 1 : 2;
      const value = (x < 16 ? 1 : 8) * (0.7 + 0.6 * random());
      if (inside) pixels.fill(value, i * 3, i * 3 + 3);
    }
    const out = denoiseLightmap(atlas, pixels, coverage);
    const stats = (data: Float32Array, x0: number, x1: number) => {
      const v: number[] = [];
      for (let y = 4; y < 28; y += 1) for (let x = x0; x < x1; x += 1) v.push(data[(y * size + x) * 3]!);
      const mean = v.reduce((a, b) => a + b, 0) / v.length;
      return { mean, noise: Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length) / mean };
    };
    expect(stats(out, 3, 12).noise).toBeLessThan(stats(pixels, 3, 12).noise * 0.35);
    expect(stats(out, 3, 12).mean).toBeCloseTo(1, 1);
    expect(stats(out, 20, 28).mean).toBeGreaterThan(7);
    expect(out[(10 * size) * 3]).toBeCloseTo(out[(10 * size + 1) * 3]!, 0);
    expect(out[(10 * size) * 3]).toBeGreaterThan(0.5);
  });
});
