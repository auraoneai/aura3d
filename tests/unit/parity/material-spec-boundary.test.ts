import { expect, it } from "vitest";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { certifyCompiledGraphMaterialSpec, isCertifiedGraphSpec } from "../../../packages/engine/src/agent-api/materials/customSpec";
import { graphFailure, isGraphFailure } from "../../../packages/engine/src/agent-api/materials/graphAdapter";

it("retains a graph certificate across the node and compiler boundary only for the original program", () => {
  const spec = {
    glsl: { fragment: "void main() { gl_FragColor = vec4(1.0); }" },
    wgsl: { vertex: "@vertex fn vs_main() -> @builtin(position) vec4f { return vec4f(0.0); }", fragment: "@fragment fn fs_main() -> @location(0) vec4f { return vec4f(1.0); }" },
    uniforms: { settings: { type: "data" as const, dataType: "f32" as const, value: 0.5 } }
  };
  certifyCompiledGraphMaterialSpec(spec);
  expect(isCertifiedGraphSpec(spec)).toBe(true);
  expect(isCertifiedGraphSpec({ ...spec })).toBe(false);
  spec.uniforms.settings.value = 0.25;
  expect(isCertifiedGraphSpec(spec)).toBe(true);
  spec.glsl.fragment = "void main() { gl_FragColor = vec4(0.0); }";
  expect(isCertifiedGraphSpec(spec)).toBe(false);
  expect(() => createCustomShaderMaterial(spec)).toThrow(/compiled graph data schema or shader sources changed/);
});

it("preserves graph diagnostics and distinguishes unsupported operations from graph cycles", () => {
  expect.assertions(3);
  try {
    graphFailure({ code: "cycle", nodeId: "b", message: "circular input" });
  } catch (error) {
    expect(isGraphFailure(error)).toBe(true);
    expect(isGraphFailure(error, "legacy-unsupported")).toBe(false);
    expect(error).toMatchObject({ diagnostics: [{ code: "cycle", nodeId: "b" }] });
  }
});
