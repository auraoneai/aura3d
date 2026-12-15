import { expect, it } from "vitest";
import { outlineCutoutShaders, pixelSceneShaders, xrDepthFragment, xrDepthVertex } from "@aura3d/rendering/contracts";
import { curveModifierShaders } from "../../packages/engine/src/agent-api/geometry/CurveModifierShaders";
import { assertRawShader } from "../../packages/engine/src/agent-api/compiler/rawShader";

function checkStages(vertex: string, fragment: string) {
  for (const stage of [vertex, fragment]) {
    expect(stage.startsWith("#version 300 es\n")).toBe(true);
    expect(stage.match(/void main\(/g)).toHaveLength(1);
  }
}

it.each([true, false])("matches both outline stages to mapped=%s", mapped => {
  const { glsl, wgsl } = outlineCutoutShaders(mapped);
  checkStages(glsl.vertex, glsl.fragment);
  expect(glsl.vertex.includes("a_uv")).toBe(mapped);
  expect(wgsl.vertex.includes("@location(2) uv")).toBe(mapped);
  expect(glsl.fragment.includes("texture(u_cutout")).toBe(mapped);
  expect(wgsl.fragment.includes("textureSample(u_cutoutTexture")).toBe(mapped);
  for (const stage of [glsl.fragment, wgsl.fragment]) expect(stage).toContain("discard");
});

it.each([[true, true], [false, true], [false, false]])("matches pixel texture=%s and snap=%s", (texture, snap) => {
  const { glsl, wgsl } = pixelSceneShaders(texture, snap);
  checkStages(glsl.vertex, glsl.fragment);
  for (const stage of [glsl.vertex, wgsl.vertex]) {
    expect(stage.includes("u_grid")).toBe(snap);
    expect(stage.includes("u_normalMatrix")).toBe(!texture);
  }
  expect(glsl.fragment.includes("textureLod")).toBe(texture);
  expect(wgsl.fragment.includes("textureSampleLevel")).toBe(texture);
});

it.each(["motion", "shadow", "color"] as const)("specializes curve bindings for %s", pass => {
  const stages = curveModifierShaders(pass);
  checkStages(stages.vertex, stages.fragment);
  const bindings = stages.portableBindings!.map(b => b.name);
  for (const [name, active] of [["u_previous", pass === "motion"], ["u_color", pass === "color"]] as const) {
    expect(bindings.includes(name)).toBe(active);
    expect((stages.vertex + stages.fragment).includes(name)).toBe(active);
    expect((stages.webgpu!.vertex + stages.webgpu!.fragment).includes(name)).toBe(active);
  }
});

it.each(["float32", "unsigned-short", "luminance-alpha"] as const)("specializes XR depth sampling for %s", format => {
  for (const array of [true, false]) {
    const fragment = xrDepthFragment(format, array);
    checkStages(xrDepthVertex, fragment);
    const sampler = format === "unsigned-short" ? "usampler2D" : "sampler2D";
    expect(fragment).toContain(`uniform highp ${sampler}${array ? "Array" : ""} depthMap;`);
    expect(fragment.includes("ivec3(pixel, layer)")).toBe(array);
    expect(fragment.includes(".ra * 255.0")).toBe(format === "luminance-alpha");
  }
});

it("rejects a commented version directive in raw shaders", () => {
  expect(() => assertRawShader({
    rawAttributes: { a_position: 0 },
    glsl: { vertex: "// #version 300 es\nvoid main(){}", fragment: xrDepthFragment("float32", false) },
    wgsl: { vertex: "@vertex", fragment: "@fragment" }
  })).toThrow(/version directive/);
});
