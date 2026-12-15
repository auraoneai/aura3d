import { describe, expect, it } from "vitest";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial.js";
import { DepthPass } from "../../../packages/rendering/src/DepthPass.js";
import { ForwardPass } from "../../../packages/rendering/src/ForwardPass.js";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice.js";
import { Geometry } from "../../../packages/rendering/src/Geometry.js";
import { tsl } from "../../../packages/engine/src/agent-api/nodes/tsl/index.js";
import { migrateTslShaderGraph } from "../../../packages/engine/src/agent-api/nodes/shaderGraph.js";
import { compileShaderGraph } from "../../../packages/rendering/src/program/ShaderGraphCompiler.js";
import { assignCustomAttributeLocations } from "../../../packages/rendering/src/VertexFormat.js";
import { createClusteredForwardLighting, DynamicLightScheduler } from "../../../packages/rendering/src/ClusteredForwardLighting.js";
import { PointLight } from "../../../packages/scene/src/PointLight.js";
import type { CollectedLight } from "../../../packages/rendering/src/LightCollector.js";

describe("R187-002, 003 and 023", () => {
  it("uses just the requested UV, instance and depth inputs and preserves them on skinned graphs", () => {
    const colorNode = tsl.vec3(tsl.uv().x, tsl.uv(1).x, tsl.uv(2).y).add(tsl.instanceIndex).mul(tsl.fragmentDepth);
    expect(tsl.evaluate(colorNode, { uv: [0, 1], uv1: [0.5, 0], uv2: [0, 1], instanceIndex: 1, depth: 0.5 }).value).toEqual([0.5, 0.75, 1]);
    expect(assignCustomAttributeLocations(["mask", "detail"], { occupied: [0,1,2,3,5,6,7,8,9,10,11,12,13] }).get("detail")).toBe(14);
    const direct = tsl.compile({ colorNode });
    expect(direct.vertex).toContain("in vec2 a_uv2;");
    expect(direct.wgsl!.vertex).toContain("@location(13) uv2");
    expect(direct.wgsl!.vertex).toContain("@builtin(instance_index)");
    expect(direct.fragment).toContain("gl_FragCoord.z");
    expect(tsl.compile({ colorNode: tsl.vec3(tsl.uv(), 0) }).wgsl!.vertex).not.toMatch(/instance_index|uv2/);
    const { graph } = migrateTslShaderGraph({ colorNode });
    for (const target of ["glsl", "wgsl"] as const) {
      const shader = compileShaderGraph(graph, target, { skinning: 8 });
      expect(shader.vertex).toContain("uv2");
      expect(shader.vertex).toContain(target === "glsl" ? "gl_InstanceID" : "@builtin(instance_index)");
      expect(shader.vertex).toContain("joints1");
    }
  });

  it("preserves instance indices in expanded forward and shadow draws with a skipped transform", () => {
    const positionNode = tsl.positionLocal.add(tsl.vec3(tsl.instanceIndex, 0, 0));
    const material = createCustomShaderMaterial(tsl.compile({ positionNode, colorNode: tsl.vec3(tsl.uv(2), 0), castShadow: true }).spec);
    const geometry = Geometry.triangle().setAttribute("uv2", { data: new Uint8Array([0,255, 255,0, 0,0]), itemSize: 2, normalized: true });
    const identity = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
    const item = { material, geometry, instanceTransforms: new Float32Array([...identity, ...new Float32Array(16), ...identity]) };
    try {
      for (const pass of [new ForwardPass({ items: [item] }), new DepthPass({ casters: [item], viewProjectionMatrix: identity })]) {
        const device = new MockRenderDevice();
        device.beginFrame(16,16);
        pass.execute({ device, width: 16, height: 16 });
        device.endFrame();
        expect(device.drawCommands.map(command => command.uniforms?.get("u_a3dInstanceBase"))).toEqual([0, 2]);
      }
      geometry.setAttribute("uv2", { data: new Float32Array(3), itemSize: 1 });
      const device = new MockRenderDevice();
      device.beginFrame(16, 16);
      expect(() => new ForwardPass({ items: [item] }).execute({ device, width: 16, height: 16 })).toThrow(/uv2/);
      device.endFrame();
    } finally { material.dispose(); geometry.dispose(); }
  });

  it("checks typed paired expressions and rejects fragment functions in displaced vertices", () => {
    const shade = tsl.code({
      stage: "fragment", inputs: ["vec3"], output: "vec3",
      glsl: "$0 + vec3(0.25)", wgsl: "$0 + vec3<f32>(0.25)", reference: value => value.add(0.25)
    });
    const colorNode = shade(tsl.positionLocal);
    const compiled = tsl.compile({ colorNode });
    expect(compiled.fragment).toContain("vec3(0.25)");
    expect(compiled.wgsl!.fragment).toContain("vec3<f32>(0.25)");
    expect(tsl.evaluate(colorNode, { positionLocal: [1, 0, -1] }).value).toEqual([1.25, 0.25, -0.75]);
    expect(() => shade(2)).toThrow(/requires/);
    expect(() => tsl.compile({ positionNode: colorNode })).toThrow(/fragment-only/);
    expect(() => tsl.compile({ colorNode: tsl.varying(colorNode) })).toThrow(/fragment-only/);
  });

  it("matches independent checker, circle, fog and environment samples", () => {
    for (const u of [-0.001, 0, 0.4999, 0.5, 0.5001, 1]) {
      expect(tsl.evaluate(tsl.checker(), { uv: [u, 0.1] }).value[0]).toBe(Math.abs(Math.floor(u * 2)) % 2);
    }
    expect(tsl.evaluate(tsl.shapeCircle([0.95, 0.5], 0.5, 0.1)).value[0]).toBeCloseTo(0.5);
    expect(tsl.evaluate(tsl.rangeFogFactor(1, 5, 2)).value[0]).toBeCloseTo(0.15625);
    expect(tsl.evaluate(tsl.densityFogFactor(0.1, 5)).value[0]).toBeCloseTo(1 - Math.exp(-0.25));
    expect(tsl.evaluate(tsl.exponentialHeightFogFactor(0.2, 1, 0, 0, 5)).value[0]).toBeCloseTo(1 - Math.exp(-1));
    const texture = tsl.pmremTexture("env", tsl.normalWorld, tsl.uv().x, 4);
    for (const roughness of [0, 0.5, 1]) {
      expect(tsl.evaluate(texture, {
        normalWorld: [1, 0, 0], uv: [roughness, 0],
        textures: (_, uv, sample) => [...uv, sample!.level!, 1]
      }).value).toEqual([0.5, 0.5, roughness * 4]);
    }
    const program = tsl.compile({ colorNode: texture });
    expect(program.fragment).toContain("textureLod(");
    expect(program.wgsl!.fragment).toContain("textureSampleLevel(");
  });

  it("follows moving cluster membership, masks inactive slots and reports the renderer's overflow", () => {
    const point = (id: string, x: number, intensity: number): CollectedLight => ({
      source: new PointLight(id), kind: "point", position: [x, 0, 0], color: [1, 1, 1],
      direction: [0, -1, 0], range: 0.1, intensity, spotAngle: 0, penumbra: 0, castsShadow: false, layerMask: 1
    });
    const scheduler = new DynamicLightScheduler();
    const identity = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
    const colorNode = tsl.clusteredLights(2, light => light.radiance.add(0.1));
    const compiled = tsl.compile({ colorNode });
    for (const source of [compiled.fragment, compiled.wgsl!.fragment]) {
      expect(source.match(/sceneList = auraGraphLightList/g)).toHaveLength(1);
      expect(source).toContain("sceneList.y");
    }
    for (const [x, budget] of [[-0.5, 2], [0.5, 2], [-0.5, 1]] as const) {
      const lights = [point("fixed", -0.5, 0.2), point("moving", x, 0.3)];
      const packet = createClusteredForwardLighting(lights, 128, 64, identity, { scheduler, maxLightsPerCluster: budget, onWarning() {} });
      try {
        const legacy: import("@aura3d/rendering").ClusteredForwardLightingDiagnostics = { ...packet.diagnostics };
        const { selectedIds: _ids, ...withoutIdentifiers } = legacy;
        expect(() => tsl.clusterDiagnostics(withoutIdentifiers, 32, 32)).toThrow(/light IDs/);
        for (const px of [32, 96]) {
          const sample = tsl.clusterDiagnostics(packet.diagnostics, px, 32, 0.5);
          const expected = lights.filter(light => (light.position[0] < 0) === (px < 64)).sort((a,b) => b.intensity - a.intensity);
          expect(sample.count).toBe(Math.min(expected.length, budget));
          expect(sample.overflow).toBe(Math.max(0, expected.length - budget));
          const colors = sample.selectedIds.map(id => Array(3).fill(lights.find(light => light.source.id === id)!.intensity));
          const result = tsl.evaluate(colorNode, { sceneLightCount: sample.count, sceneLightRadiance0: colors[0]!, sceneLightRadiance1: colors[1]! });
          expect(result.value[0]).toBeCloseTo(expected.slice(0, budget).reduce((sum, light) => sum + light.intensity + 0.1, 0), 6);
        }
      } finally { packet.dispose(); }
    }
  });
});
