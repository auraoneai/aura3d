import { describe, expect, it } from "vitest";
import { material, texture } from "../../../packages/engine/src/public/index";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { queueRuntimeLightPatch, updateRuntimeLight } from "../../../packages/engine/src/agent-api/compiler/lights";
import {
  DirectionalLight, DirectionalLightShadow, HemisphereLight, LightShadow,
  PointLight, PointLightShadow, Scene, SpotLight, SpotLightShadow
} from "../../../packages/scene/src/index";
import {
  DepthPass, Geometry, LightCollector, MockRenderDevice, VertexBuffer, VertexFormat,
  collectHemisphereLights, collectLight, globalShaderSource
} from "../../../packages/rendering/src/index";

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as const;

describe("Workstream B2 Batch 1: Skinning, Distance/Normal Materials, HemisphereLight, Shadow Classes", () => {
  it("L101: allows shadowDistance alongside depthStages/skinningStages and makes material.distance deformable", () => {
    const disp = texture.data({ width: 1, height: 1, data: new Uint8Array([128, 128, 128, 255]) });
    const spec = material.distance({
      referencePosition: [1, 2, 3],
      near: 0.5,
      far: 20,
      displacementMap: disp,
      displacementScale: 0.4,
      displacementBias: -0.1
    });
    expect(spec.custom?.depthStages).toBeDefined();
    expect(spec.custom?.skinningStages).toBeDefined();
    expect(spec.custom?.shadowDistance).toBeDefined();
    const compiled = createCustomShaderMaterial(spec.custom!);
    const device = new MockRenderDevice();
    const vertices = new VertexBuffer(VertexFormat.P3N3J4W4, 3);
    for (let i = 0; i < 3; i++) {
      vertices.setAttribute(i, "position", [i === 1 ? 1 : 0, i === 2 ? 1 : 0, 0]);
      vertices.setAttribute(i, "normal", [0, 0, 1]);
      vertices.setAttribute(i, "weights", [1, 0, 0, 0]);
    }
    const geometry = new Geometry(vertices);
    try {
      expect(compiled.customDistanceShaderKey).toBeTruthy();
      const skin4Dist = compiled.graphSkinningVariant(4, "float", "float", "distance");
      const skin8Dist = compiled.graphSkinningVariant(8, "uint", "uint", "distance");
      expect(skin4Dist).toBeTruthy();
      expect(skin8Dist).toBeTruthy();
      expect(globalShaderSource(skin4Dist!)!.fragment).toContain("u_shadowPoint");
      expect(globalShaderSource(skin8Dist!)!.webgpu!.fragment).toContain("aura.u_shadowPoint");
      device.beginFrame(16, 16);
      new DepthPass({
        casters: [{ geometry, material: compiled, modelMatrix: IDENTITY, skinning: { matrices: new Float32Array(IDENTITY), jointCount: 1 } }],
        shadowPoint: [1, 2, 3, 10]
      }).execute({ device, width: 16, height: 16 });
      device.endFrame();
      expect(device.drawCommands).toHaveLength(1);
      expect(device.drawCommands[0]!.uniforms!.get("u_shadowPoint")).toEqual([1, 2, 3, 10]);
      expect(device.drawCommands[0]!.uniforms!.get("u_jointCount")).toBe(1);
    } finally {
      geometry.dispose();
      compiled.dispose();
      disp.dispose();
      device.dispose();
    }
  });

  it("L104: bare material.normal() and material.normal({ displacementMap }) support skinning and displacement", () => {
    const disp = texture.data({ width: 1, height: 1, data: new Uint8Array([200, 200, 200, 255]) });
    const bare = createCustomShaderMaterial(material.normal().custom!);
    const displaced = createCustomShaderMaterial(material.normal({ side: "double", displacementMap: disp, displacementScale: 0.25 }).custom!);
    try {
      expect(bare.graphSkinningVariant(4, "float", "float", "forward")).toBeTruthy();
      expect(bare.graphSkinningVariant(8, "uint", "sint", "depth")).toBeTruthy();
      expect(displaced.sources.glsl.vertex).toContain("u_clDisplacementMap");
      expect(displaced.sources.wgsl!.vertex).toContain("u_clDisplacementMapTexture");
      expect(displaced.graphSkinningVariant(8, "float", "float", "forward")).toBeTruthy();
    } finally {
      bare.dispose();
      displaced.dispose();
      disp.dispose();
    }
  });

  it("L194: HemisphereLight exists in @aura3d/scene and AuraLightPatch wires runtime groundColor", () => {
    const scene = new Scene();
    const hemi = scene.createLight("hemisphere", "sky-hemi");
    expect(hemi).toBeInstanceOf(HemisphereLight);
    hemi.skyColor = [0.4, 0.7, 1.0];
    hemi.groundColor = [0.2, 0.15, 0.1];
    hemi.intensity = 1.5;
    hemi.transform.setPosition(0, 4, 3);
    scene.root.addChild(hemi);
    scene.update();
    const collected = collectHemisphereLights(scene);
    expect(collected).toHaveLength(1);
    expect(collected[0]!.skyColor).toEqual([0.4, 0.7, 1.0]);
    expect(collected[0]!.groundColor).toEqual([0.2, 0.15, 0.1]);
    expect(collected[0]!.direction[1]).toBeCloseTo(0.8);
    expect(collected[0]!.direction[2]).toBeCloseTo(0.6);
    // Punctual collector does not consume hemisphere lights
    expect(new LightCollector().collect(scene)).toHaveLength(0);

    // Runtime AuraLightPatch groundColor patching & transition
    const node = { kind: "light", light: "hemisphere", color: "#bcd7ff", groundColor: "#352f28", intensity: 1, position: [0, 1, 0] } as any;
    const handle = { id: "hemi-1", visible: true, version: 1, position: [0, 1, 0] as const, getWorldPosition: () => [0, 1, 0] as const, setPosition() {} };
    queueRuntimeLightPatch(handle, { skyColor: "#0088ff", groundColor: "#ff4400", intensity: 2 });
    updateRuntimeLight(node, handle as any, [], 0.1);
    expect(node.color).toBe("#0088ff");
    expect(node.groundColor).toBe("#ff4400");
    expect(node.intensity).toBe(2);
    scene.dispose();
  });

  it("L228: Light.shadow classes, per-light autoUpdate/needsUpdate, and setLight softness/filter parity", () => {
    const dir = new DirectionalLight("sun");
    const spot = new SpotLight("spot");
    const point = new PointLight("point");
    expect(dir.shadow).toBeInstanceOf(LightShadow);
    expect(dir.shadow).toBeInstanceOf(DirectionalLightShadow);
    expect(spot.shadow).toBeInstanceOf(SpotLightShadow);
    expect(point.shadow).toBeInstanceOf(PointLightShadow);

    spot.castsShadow = true;
    spot.shadow.setMapSize(1024, 1024);
    spot.shadow.bias = -0.0005;
    spot.shadow.normalBias = 0.02;
    spot.shadow.normalBiasUnits = "world";
    spot.shadow.filter = "pcss";
    spot.shadow.softness = 2.5;
    spot.shadow.filterQuality = "quality";
    spot.shadow.focus = 0.75;
    spot.shadow.camera.near = 0.25;
    spot.shadow.camera.far = 30;
    spot.shadow.autoUpdate = false;
    spot.shadow.needsUpdate = true;
    const collected = collectLight(spot);
    expect(collected.localShadow).toMatchObject({
      mapSize: 1024,
      mapHeight: 1024,
      bias: -0.0005,
      normalBias: 0.02,
      normalBiasUnits: "world",
      filter: "pcss",
      softness: 2.5,
      filterQuality: "quality",
      focus: 0.75,
      near: 0.25,
      far: 30,
      autoUpdate: false,
      needsUpdate: true
    });
    expect(collected.localShadow!.updateRevision).toBeGreaterThan(0);

    // setLight({ shadow }) supports filter, softness, filterQuality, autoUpdate, needsUpdate
    const handle = { id: "spot-1", visible: true, version: 1, position: [0, 3, 0] as const, setPosition() {} };
    expect(() => queueRuntimeLightPatch(handle, {
      shadow: { filter: "pcf", softness: 3, filterQuality: "quality", autoUpdate: false, needsUpdate: true }
    })).not.toThrow();
    expect(() => queueRuntimeLightPatch(handle, { shadow: { softness: -1 } })).toThrow(/SHADOW_SOFTNESS_INVALID/);
    expect(() => queueRuntimeLightPatch(handle, { shadow: { filter: "invalid" as any } })).toThrow(/SHADOW_FILTER_INVALID/);
  });
});
