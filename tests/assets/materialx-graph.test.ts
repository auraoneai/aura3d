import { describe, expect, it } from "vitest";
import { Texture } from "@aura3d/rendering";
import { compileShaderGraph } from "@aura3d/rendering/shader-graph";
import * as graphRuntime from "@aura3d/engine/shader-graph-runtime";
import {
  createMaterialXGraph, createMaterialXMaterial, evaluateMaterialXDisplacement,
  evaluateMaterialXExpression, parseMaterialXDocument
} from "../../packages/assets/src/loaders/MaterialDocumentLoader";

const ramp = `<materialx version="1.39">
  <texcoord name="uv" type="vector2"/>
  <extract name="u" type="float"><input name="in" nodename="uv"/><input name="index" type="integer" value="0"/></extract>
  <multiply name="gain" type="float"><input name="in1" type="float" value="0.25"/><input name="in2" type="float" value="2"/></multiply>
  <mix name="ramp" type="float"><input name="bg" type="float" value="0.1"/><input name="fg" type="float" value="0.9"/><input name="mix" nodename="u"/></mix>
  <standard_surface name="s"><input name="specular_roughness" nodename="ramp"/></standard_surface>
  <displacement name="d"><input name="displacement" nodename="u"/><input name="scale" nodename="gain"/></displacement>
  <surfacematerial name="paint"><input name="surfaceshader" nodename="s"/><input name="displacementshader" nodename="d"/></surfacematerial>
</materialx>`;

// Interpret just the emitted ramp fixture, independently of the MaterialX evaluator.
// The plane starts at z=2 and its normal points along the depth axis.
function sampleRamp(graph: graphRuntime.ShaderGraphDocument, u: number) {
  const inputs: Record<string, number[]> = { uv0: [u, 0.3], normalLocal: [0, 0, 1], positionLocal: [0, 0, 2] };
  function read(id: string): number[] {
    const node = graph.nodes.find(n => n.id === id)!;
    const args = (node.inputs ?? []).map(read);
    const a = args[0]!;
    switch (node.op) {
      case "constant": return typeof node.value === "number" ? [node.value] : [...node.value as readonly number[]];
      case "input": return inputs[node.name!]!;
      case "swizzle": return Array.from(node.components!, c => a["xyzw".indexOf(c)]!);
      case "construct": return args.flat();
      case "normalize": return a.map(x => x / Math.hypot(...a));
      case "mix": return a.map((x, i) => x + (args[1]![i]! - x) * args[2]![i]!);
      case "mul": return a.map((x, i) => x * args[1]![i]!);
      case "add": return a.map((x, i) => x + args[1]![i]!);
      default: throw new Error(`Unexpected ramp operation ${node.op}`);
    }
  }
  return { roughness: read(graph.outputs!.roughness!)[0], depth: read(graph.outputs!.position!)[2] };
}

describe("R187-574 MaterialX shader graph", () => {
  it("retains UV dependence and folds the scale in the shared displacement path", () => {
    const surface = parseMaterialXDocument(ramp).materials[0]!;
    const { graph } = createMaterialXGraph(surface);
    for (const [u, roughness] of [[0, 0.1], [0.25, 0.3], [0.75, 0.7], [1, 0.9]] as const) {
      const uv = [u, 0.3] as const;
      const sample = sampleRamp(graph, u);
      expect(sample.roughness).toBeCloseTo(roughness, 2);
      expect(sample.depth).toBeCloseTo(2 + u * 0.5, 5);
      expect(evaluateMaterialXExpression(surface.parameters.specular_roughness!, { uv })).toBeCloseTo(roughness, 2);
      expect(evaluateMaterialXDisplacement(surface, { uv })).toBeCloseTo(u * 0.5, 5);
    }
    expect(graph.nodes.find(n => n.id === graph.outputs!.roughness)?.op).toBe("mix");
    expect(graph.nodes.filter(n => n.name === "uv0")).toHaveLength(1);
    expect(graph.nodes.some(n => n.value === 0.5)).toBe(true);
    expect(graph.nodes.some(n => n.value === 0.25)).toBe(false);
    for (const target of ["glsl", "wgsl"] as const) {
      const compiled = compileShaderGraph(graph, target);
      expect(compiled.depth?.vertex).toContain("0.5");
      expect(compiled.vertex).toContain("0.5");
      expect(compiled.fragment).toContain("mix(");
    }
    const material = createMaterialXMaterial(surface, { graphRuntime });
    expect(material).toMatchObject({ graphDisplaced: true, graphLightingModel: "metallic-roughness", customDepthShaderKey: expect.any(String) });
    material.dispose();
  });

  it("samples the same borrowed image at transformed coordinates in both stages", () => {
    const surface = parseMaterialXDocument(ramp.replace(/<extract.*<\/extract>/, `
      <multiply name="double" type="vector2"><input name="in1" nodename="uv"/><input name="in2" type="float" value="2"/></multiply>
      <image name="u" type="float"><input name="file" type="filename" value="height.png"/><input name="texcoord" nodename="double"/></image>`)).materials[0]!;
    const texture = new Texture({ width: 1, height: 1, data: new Uint8Array([128, 0, 0, 255]) });
    const textures = new Map([["height.png", texture]]);
    expect(() => createMaterialXGraph(surface)).toThrow(/TEXTURE_REQUIRED.*height.png/);
    const { graph, uniforms } = createMaterialXGraph(surface, { textures });
    expect(Object.values(uniforms)).toEqual([texture]);
    expect(evaluateMaterialXDisplacement(surface, { uv: [0.2, 0], sampleImage: (_, uv) => uv[0] })).toBeCloseTo(0.2);
    expect(compileShaderGraph(graph, "glsl").depth?.vertex).toContain("textureLod(");
    expect(compileShaderGraph(graph, "wgsl").depth?.vertex).toContain("textureSampleLevel(");
    const material = createMaterialXMaterial(surface, { graphRuntime, textures });
    material.dispose();
    expect(texture.disposed).toBe(false);
    texture.dispose();
  });

  it("requires a basis for vector displacement and preserves the paired vertex shader", () => {
    const surface = parseMaterialXDocument(ramp.replace('name="displacement" nodename="u"', 'name="displacement" type="vector3" value="0.1,0.2,0.3"')).materials[0]!;
    expect(() => createMaterialXGraph(surface)).toThrow(/TANGENT_REQUIRED/);
    const { graph } = createMaterialXGraph(surface, { tangent: [1, 0, 0, -1] });
    for (const target of ["glsl", "wgsl"] as const) {
      const compiled = compileShaderGraph(graph, target);
      expect(compiled.depth?.vertex).toContain("cross(");
      expect(compiled.vertex).toContain("cross(");
    }
  });

  it("rejects invalid dynamic operations and missing runtime instead of baking one UV", () => {
    const invalid = parseMaterialXDocument(ramp.replace(/<mix.*<\/mix>/,
      '<divide name="ramp"><input name="in1" nodename="u"/><input name="in2" type="float" value="0"/></divide>')).materials[0]!;
    expect(() => createMaterialXGraph(invalid)).toThrow(/DIVIDE_BY_ZERO/);
    expect(() => createMaterialXMaterial(parseMaterialXDocument(ramp).materials[0]!)).toThrow(/GRAPH_RUNTIME_REQUIRED/);
  });

  it("detects cycles through texture coordinates and preserves unsupported node identities", () => {
    expect(() => parseMaterialXDocument(ramp.replace('<texcoord name="uv" type="vector2"/>',
      '<image name="uv" type="vector2"><input name="file" value="x.png"/><input name="texcoord" nodename="u"/></image>'))).toThrow(/MATERIALX_CYCLE/);
    const unsupported = parseMaterialXDocument(ramp.replace('<texcoord name="uv"', '<unknown name="uv"')).materials[0]!;
    expect(() => createMaterialXMaterial(unsupported, { graphRuntime })).toThrow(/MATERIALX_UNSUPPORTED_NODE: uv/);
  });
});
