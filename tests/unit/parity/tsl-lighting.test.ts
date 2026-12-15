import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { tsl } from "../../../packages/engine/src/agent-api/nodes/tsl/index.js";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial.js";
import { compileShaderGraph, type ShaderGraphDocument } from "../../../packages/rendering/src/program/ShaderGraphCompiler.js";

describe("R187-007 read-only scene lighting", () => {
  it("covers the inventoried lighting surface", () => {
    const families = JSON.parse(readFileSync("tools/bench-vs-threejs/visual/tsl-families.json", "utf8"));
    for (const name of families["R187-007"]) expect(tsl.supportedNames).toContain(name);
  });

  it("isolates signed light responses, shadow and indirect occlusion", () => {
    const ao = tsl.uniform(1);
    const indirect = tsl.lightingContext();
    const colorNode = tsl.lights(2, light => light.radiance.mul(light.direction.x).mul(light.visibility))
      .add(tsl.ambientOcclusion(indirect.ambient.add(indirect.diffuse), ao)).add(indirect.specular);
    const probe = (key: number, fill: number, visibility: number, occlusion: number) => tsl.evaluate(colorNode, {
      sceneLightDirection0: [1, 0, 0], sceneLightRadiance0: [key, 0, 0], sceneLightVisibility0: visibility,
      sceneLightDirection1: [-1, 0, 0], sceneLightRadiance1: [0, fill, 0], sceneLightVisibility1: 1,
      sceneAmbient: [0, 0, 1], sceneDiffuse: [0, 0, 3], sceneSpecular: [0, 0, 0.5], uniforms: new Map([[ao, occlusion]])
    }).value;
    expect(probe(4, 2, 1, 1)).toEqual([4, -2, 4.5]);
    expect(probe(0, 2, 1, 1)).toEqual([0, -2, 4.5]);
    expect(probe(4, 0, 1, 1)).toEqual([4, 0, 4.5]);
    expect(probe(4, 2, 0.25, 1)).toEqual([1, -2, 4.5]);
    expect(probe(4, 2, 1, 0.25)).toEqual([4, -2, 1.5]);
    const result = tsl.compile({ colorNode });
    expect(result.uniforms).toHaveLength(1);
    for (const shader of [result.fragment, result.wgsl!.fragment]) {
      expect(shader.match(/auraGraphSampleLight\(sceneList,/g)).toHaveLength(2);
      expect(shader).toContain("sceneSample1.visibility");
      expect(shader).toContain("auraGraph_sceneSpecular = auraGraph_envSpecular");
      expect(shader).not.toContain("auraGraph_direct + auraGraph_indirect");
      expect(shader).not.toContain("undefined");
    }
  });

  it("preserves each signed rim term and requests the native bindings", () => {
    const rim = tsl.normalWorld.dot(tsl.vec3(0, 0, 1)).saturate().oneMinus().pow(2);
    const colorNode = tsl.lights(2, light =>
      light.radiance.mul(light.direction.dot(tsl.normalWorld)).mul(light.visibility).mul(rim));
    for (const [left, right] of [[1, 1], [1, 0], [0, 1]] as const) {
      const response = tsl.evaluate(colorNode, {
        normalWorld: [0.8, 0, 0.6],
        sceneLightDirection0: [1, 0, 0], sceneLightRadiance0: [left, 0, 0], sceneLightVisibility0: 0.75,
        sceneLightDirection1: [-1, 0, 0], sceneLightRadiance1: [0, right, 0], sceneLightVisibility1: 0.5
      }).value;
      expect(response[0]).toBeCloseTo(0.8 * 0.75 * 0.16 * left, 6);
      expect(response[1]).toBeCloseTo(-0.8 * 0.5 * 0.16 * right, 6);
    }
    const material = createCustomShaderMaterial(tsl.compile({ colorNode }).spec);
    try {
      expect(material.graphLightingModel).toBe("metallic-roughness");
      expect(material.sources.glsl.fragment).toContain("auraGraphSampleLight(sceneList, 1");
    } finally { material.dispose(); }
  });

  it("evaluates authored point attenuation and depth comparisons", () => {
    const light = tsl.directPointLight([2, 0, 0], [4, 2, 1], 4);
    expect(tsl.evaluate(light.direction, { positionWorld: [0, 0, 0] }).value).toEqual([1, 0, 0]);
    expect(tsl.evaluate(light.radiance, { positionWorld: [0, 0, 0] }).value[0]).toBeCloseTo((1 - 1 / 16) ** 2);
    expect(tsl.evaluate(tsl.getDistanceAttenuation(2, 0)).value).toEqual([0.25]);
    expect(tsl.evaluate(tsl.BasicPointShadowFilter([0, 0, 2], 4, 0.5)).value).toEqual([1]);
    expect(tsl.evaluate(tsl.PointShadowFilter([2, 0, 0], 4, [0.4, 0.6])).value).toEqual([0.5]);
    expect(tsl.evaluate(tsl.VSMShadowFilter(0.75, 0.5, 0.25)).value).toEqual([0.5]);
    expect(tsl.evaluate(tsl.pointShadow(0, 0.5), { sceneLightVisibility0: 0.25 }).value).toEqual([0.625]);
    expect(tsl.evaluate(tsl.shadow(1), { sceneLightVisibility1: 0.75 }).value).toEqual([0.75]);
  });

  it("evaluates and compiles BasicShadowFilter, PCFShadowFilter, and shadowPositionWorld directly (R187-007)", () => {
    // Direct BasicShadowFilter comparisons: depth >= receiverDepth => 1 (lit), depth < receiverDepth => 0 (shadowed).
    expect(tsl.evaluate(tsl.BasicShadowFilter(0.5, 0.75)).value).toEqual([1]);
    expect(tsl.evaluate(tsl.BasicShadowFilter(0.5, 0.5)).value).toEqual([1]);
    expect(tsl.evaluate(tsl.BasicShadowFilter(0.5, 0.25)).value).toEqual([0]);

    // Direct PCFShadowFilter averaging over explicit depth taps, plus sample-count bounds.
    expect(tsl.evaluate(tsl.PCFShadowFilter(0.5, [0.25, 0.5, 0.75, 0.9])).value).toEqual([0.75]);
    expect(tsl.evaluate(tsl.PCFShadowFilter(0.8, [0.2, 0.4])).value).toEqual([0]);
    expect(() => tsl.PCFShadowFilter(0.5, [])).toThrow(/1\.\.32/);
    expect(() => tsl.PCFShadowFilter(0.5, Array.from({ length: 33 }, () => 0.5))).toThrow(/1\.\.32/);

    // Direct shadowPositionWorld builtin evaluation and portable GLSL + WGSL compilation.
    expect(tsl.evaluate(tsl.shadowPositionWorld, { positionWorld: [1.5, 2.5, -3.5] }).value).toEqual([1.5, 2.5, -3.5]);
    const receiverDepth = tsl.shadowPositionWorld.z.abs().div(10);
    const hardShadow = tsl.BasicShadowFilter(receiverDepth, 0.4);
    const softShadow = tsl.PCFShadowFilter(receiverDepth, [0.2, 0.4, 0.6, 0.8]);
    const combined = tsl.vec3(hardShadow, softShadow, tsl.shadowPositionWorld.y.saturate());
    expect(tsl.evaluate(combined, { positionWorld: [0, 0.5, -3.5] }).value).toEqual([1, 0.75, 0.5]);
    expect(tsl.evaluate(combined, { positionWorld: [0, 0.5, -5.0] }).value).toEqual([0, 0.5, 0.5]);

    const compiled = tsl.compile({ colorNode: combined });
    expect(compiled.fragment).toContain("step(");
    expect(compiled.fragment).toContain("vTslPositionWorld");
    expect(compiled.wgsl!.fragment).toContain("step(");
    expect(compiled.wgsl!.fragment).toContain("vTslPositionWorld");
  });

  it("rejects out of range, vertex, alpha-depth and double lighting requests", () => {
    expect(() => tsl.sceneLight(64)).toThrow(/slot/);
    expect(() => tsl.lights(1.5, l => l.radiance)).toThrow(/count/);
    const graph: ShaderGraphDocument = { version: 1, stage: "material", nodes: [
      { id: "l", op: "input", name: "sceneLightRadiance1", type: "vec3" },
      { id: "v", op: "input", name: "sceneLightVisibility1", type: "f32" }
    ] };
    for (const target of ["glsl", "wgsl"] as const) {
      expect(() => compileShaderGraph({ ...graph, outputs: { position: "l" } }, target)).toThrow(/invalid-stage/);
      expect(() => compileShaderGraph({ ...graph, outputs: { color: "l", roughness: "v" } }, target)).toThrow(/invalid-output/);
      expect(() => compileShaderGraph({ ...graph, alphaTest: 0.2, outputs: { opacity: "v" } }, target)).toThrow(/alpha-test-shadow/);
    }
  });
});

describe("R187-024 live probe grid", () => {
  it("preserves the arbitrary world expression and requests the frame grid in both portable stages", () => {
    const colorNode = tsl.lightProbeGrid(tsl.positionWorld.add(tsl.vec3(0.25, 0, 0)), tsl.normalWorld);
    const material = createCustomShaderMaterial(tsl.compile({ colorNode }).spec);
    try {
      expect(material.graphUsesProbeGrid).toBe(true);
      for (const source of [material.sources.glsl.fragment, material.sources.wgsl!.fragment]) {
        expect(source).toContain("auraGraphProbeGrid(");
        expect(source).toContain("u_a3dNativeProbeTexture");
        expect(source).toContain("0.25");
      }
    } finally { material.dispose(); }
  });
});
