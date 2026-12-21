/**
 * Consumer probes for the `material.node` options documented in docs/api/parity-tsl-webgpu.md. Each row of
 * NODE_MATERIAL_OPTION_ROWS names what an option changes on the compiled material; the row's two probe values must
 * give two different observations there, and a few are pinned to the value expected. This is not pixel evidence: the
 * rendered checks are in tests/browser/parity-tsl-webgpu.spec.ts.
 */
import { describe, expect, it } from "vitest";
import { NODE_MATERIAL_OPTION_ROWS } from "../../../packages/engine/src/agent-api/compiler/optionCoverage";
import { createProductionRuntimePrimitiveEntries } from "../../../packages/engine/src/agent-api/compiler/primitives";
import type { AuraCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import type { OptionCoverageRow } from "../../../packages/engine/src/contracts/compiler";
import type { TslMaterialNodeOptions } from "../../../packages/engine/src/agent-api/nodes/tsl/emit";
import { compilePrimitiveControl } from "../../../packages/engine/src/agent-api/nodes/primitiveGraph";
import { material } from "../../../packages/engine/src/agent-api/nodes/material";
import { primitives } from "../../../packages/engine/src/agent-api/nodes/primitives";

/** Options a field needs beside it before it has any effect. */
const COMPANIONS: Readonly<Record<string, TslMaterialNodeOptions>> = {
  anisotropyNode: { lightingModel: "physical" },
  anisotropyRotationNode: { lightingModel: "physical", anisotropyNode: 0.7 },
  anisotropyTangentNode: { lightingModel: "physical", anisotropyNode: 0.7 },
  attenuationColorNode: { lightingModel: "physical", transmissionNode: 0.8, thicknessNode: 0.4 },
  attenuationDistanceNode: { lightingModel: "physical", transmissionNode: 0.8, thicknessNode: 0.4 },
  attenuationNode: { lightingModel: "sss" },
  clearcoatNode: { lightingModel: "physical" },
  clearcoatNormalNode: { lightingModel: "physical", clearcoatNode: 0.7 },
  clearcoatRoughnessNode: { lightingModel: "physical", clearcoatNode: 0.7 },
  diffuseTransmissionColorNode: { lightingModel: "physical", diffuseTransmissionNode: 0.7 },
  diffuseTransmissionNode: { lightingModel: "physical" },
  dispersionNode: { lightingModel: "physical", transmissionNode: 0.8, thicknessNode: 0.4 },
  distortionNode: { lightingModel: "sss" },
  iorNode: { lightingModel: "physical" },
  iridescenceIORNode: { lightingModel: "physical", iridescenceNode: 0.7 },
  iridescenceNode: { lightingModel: "physical" },
  iridescenceThicknessNode: { lightingModel: "physical", iridescenceNode: 0.7 },
  lightingModel: { colorNode: [0.2, 0.3, 0.5] },
  pointSizeNode: { lightingModel: "basic" },
  powerNode: { lightingModel: "sss" },
  rampNode: { lightingModel: "toon" },
  scaleNode: { lightingModel: "sss" },
  scatteringColorNode: { lightingModel: "sss" },
  shadowVisibilityNode: { lightingModel: "basic" },
  sheenColorNode: { lightingModel: "physical", sheenNode: 0.7 },
  sheenNode: { lightingModel: "physical" },
  sheenRoughnessNode: { lightingModel: "physical", sheenNode: 0.7 },
  shininessNode: { lightingModel: "phong" },
  specularColorNode: { lightingModel: "physical" },
  specularIntensityNode: { lightingModel: "physical" },
  specularNode: { lightingModel: "phong" },
  spriteRotationNode: { lightingModel: "basic" },
  thicknessNode: { lightingModel: "physical", transmissionNode: 0.8 },
  transmissionNode: { lightingModel: "physical" },
  aoNode: { roughnessNode: 0.5 },
  envNode: { roughnessNode: 0.5 },
  lightsNode: { roughnessNode: 0.5 },
  shadowNode: { roughnessNode: 0.5 },
  outputNode: { roughnessNode: 0.5 },
  vertexNode: { roughnessNode: 0.5 },
  depthNode: { roughnessNode: 0.5 },
  backdropNode: { lightingModel: "physical", transmissionNode: 0.8, thicknessNode: 0.4 },
  // The displaced shadow only matters for a material that displaces.
  castShadow: { colorNode: [1, 0, 0], positionNode: [0, 1, 0] },
  // The alpha test needs an alpha that is not the constant 1.
  alphaTest: { colorNode: [1, 0, 0, 0.5] },
  // A custom preprocessor define changes the baked source only where the source reads it; the define line itself is observed.
  defines: { colorNode: [1, 0, 0] }
};

function observe(row: OptionCoverageRow, value: unknown): unknown {
  const spec = material.node({ ...COMPANIONS[row.field], [row.field]: value } as TslMaterialNodeOptions);
  if (row.observation === "nodeMaterial.sizeOrAngle") {
    const evaluate = compilePrimitiveControl(spec.primitiveGraph!, row.field === "pointSizeNode" ? "points" : "sprite");
    return evaluate(0).sizeOrAngle;
  }
  const entries = createProductionRuntimePrimitiveEntries([primitives.box({ material: spec }).toJSON()]);
  const compiled = entries[0]!.resources[0]!.material as AuraCustomShaderMaterial;
  try {
    switch (row.observation) {
      case "nodeMaterial.glsl.fragment": return compiled.sources.glsl.fragment;
      case "nodeMaterial.glsl.vertex": return compiled.sources.glsl.vertex;
      case "nodeMaterial.wgsl.fragment": return compiled.sources.wgsl?.fragment;
      case "nodeMaterial.blend": return compiled.renderState.blend;
      case "nodeMaterial.blendMode": return compiled.renderState.blendMode;
      case "nodeMaterial.depthWrite": return compiled.renderState.depthWrite;
      case "nodeMaterial.depthTest": return compiled.renderState.depthTest;
      case "nodeMaterial.cullMode": return compiled.renderState.cullMode;
      case "nodeMaterial.customDepthProgram": return compiled.customDepthShaderKey !== undefined;
      case "nodeMaterial.depthFunc": return compiled.renderState.depthCompareV2;
      case "nodeMaterial.polygonOffset": return compiled.renderState.polygonOffset;
      case "nodeMaterial.colorWrite": return compiled.renderState.colorWrite;
      case "nodeMaterial.stencil": return compiled.renderState.stencil;
      case "nodeMaterial.blendEquation": return compiled.renderState.blendMode;
      case "nodeMaterial.shadowSide": return compiled.renderState.shadowCullMode;
      default: throw new Error(`No node material consumer for ${row.observation}`);
    }
  } finally {
    compiled.dispose();
  }
}

describe("material.node option probes", () => {
  const row = (field: string): OptionCoverageRow => NODE_MATERIAL_OPTION_ROWS.find((candidate) => candidate.field === field)!;

  it("covers every option of material.node once", () => {
    const fields = NODE_MATERIAL_OPTION_ROWS.map((candidate) => candidate.field).sort();
    expect(fields).toEqual([
      "alphaTest", "anisotropyNode", "anisotropyRotationNode", "anisotropyTangentNode", "aoNode",
      "attenuationColorNode", "attenuationDistanceNode", "attenuationNode", "backdropNode", "backend",
      "blendEquation", "blending", "castShadow", "clearcoatNode", "clearcoatNormalNode",
      "clearcoatRoughnessNode", "colorNode", "colorWrite", "defines", "depthFunc",
      "depthNode", "depthTest", "depthWrite", "diffuseTransmissionColorNode", "diffuseTransmissionNode",
      "dispersionNode", "distortionNode", "emissiveNode", "envNode", "fog",
      "fragmentNode", "iorNode", "iridescenceIORNode", "iridescenceNode", "iridescenceThicknessNode",
      "lightingModel", "lightsNode", "metalnessNode", "normalNode", "opacityNode",
      "outputNode", "pointSizeNode", "polygonOffset", "positionNode", "powerNode",
      "rampNode", "roughnessNode", "scaleNode", "scatteringColorNode", "shadowNode",
      "shadowSide", "shadowVisibilityNode", "sheenColorNode", "sheenNode", "sheenRoughnessNode",
      "shininessNode", "side", "specularColorNode", "specularIntensityNode", "specularNode",
      "spriteRotationNode", "stencil", "thicknessNode", "transmissionNode", "transparent",
      "vertexNode"
    ]);
    expect(NODE_MATERIAL_OPTION_ROWS.every((candidate) => candidate.builder === "material.node" && candidate.disposition === "runtime")).toBe(true);
  });

  it.each(NODE_MATERIAL_OPTION_ROWS.map((candidate) => [candidate.field, candidate] as const))("material.node.%s reaches its named consumer", (_field, candidate) => {
    const a = observe(candidate, candidate.probeValueA);
    const b = observe(candidate, candidate.probeValueB);
    expect(a, `${candidate.field} -> ${candidate.observation} (value A)`).toBeDefined();
    expect(b, `${candidate.field} -> ${candidate.observation} (value B)`).toBeDefined();
    expect(a, `${candidate.field} -> ${candidate.observation}`).not.toEqual(b);
  });

  it("pins the observation to the authored value, not to any difference", () => {
    // Node slots: the authored constant is in the generated stage.
    expect(observe(row("colorNode"), [0.25, 0.5, 0.75])).toContain("vec3(0.25, 0.5, 0.75)");
    expect(observe(row("emissiveNode"), [0.125, 0, 0])).toContain("vec3(0.125, 0.0, 0.0)");
    expect(observe(row("opacityNode"), 0.375)).toContain("tslAlpha *= 0.375;");
    expect(observe(row("positionNode"), [0, 0.625, 0])).toContain("vec3 tslPosition = vec3(0.0, 0.625, 0.0);");
    expect(observe(row("alphaTest"), 0.375)).toContain("if (tslAlpha < 0.375) discard;");
    // Lit slots: the shader graph adapter's lit program carries the authored constant.
    expect(observe(row("roughnessNode"), 0.625)).toMatch(/auraGraph_roughness = clamp\([^;]*0\.625/);
    expect(observe(row("metalnessNode"), 0.875)).toMatch(/auraGraph_metalness = clamp\([^;]*0\.875/);
    expect(observe(row("normalNode"), [0, 0.6, 0.8])).toMatch(/auraGraph_normal = [^;]*vec3\(0\.0, 0\.6[0-9]*, 0\.8[0-9]*\)/);
    // Fog: the WGSL stage mixes the scene fog in only when asked.
    expect(observe(row("fog"), true)).toContain("tslSceneFog(");
    expect(observe(row("fog"), false)).not.toContain("tslSceneFog(");
    // Back end: "wgsl" takes the graph adapter for a tree it accepts, the default takes the direct emitter.
    expect(observe(row("backend"), "wgsl")).toContain("AuraGraphVertexOut");
    expect(observe(row("backend"), "glsl")).not.toContain("AuraGraphVertexOut");
    // Shadow casting: a depth program of its own only when asked.
    expect(observe(row("castShadow"), true)).toBe(true);
    expect(observe(row("castShadow"), false)).toBe(false);
    // Render state.
    expect(observe(row("transparent"), true)).toBe(true);
    expect(observe(row("transparent"), false)).toBe(false);
    expect(observe(row("depthWrite"), false)).toBe(false);
    expect(observe(row("depthTest"), false)).toBe(false);
    expect(observe(row("side"), "double")).toBe("none");
    expect(observe(row("side"), "front")).toBe("back");
    expect(observe(row("blending"), "additive")).toBe("additive");
    expect(observe(row("blending"), "multiply")).toBe("multiply");
  });
});
