// three.js-style GLSL declares its own uniforms. A declaration of one of the material's uniforms is that uniform, not a
// second one nothing writes (which drew zeros).
import { describe, expect, it } from "vitest";
import { material } from "../../../packages/engine/src/agent-api/index";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { globalShaderSource } from "../../../packages/rendering/src/ShaderLibrary";

describe("material.custom with author-declared uniforms", () => {
  it("binds them to the material's values", () => {
    const spec = material.custom({
      glsl: { fragment: "uniform vec3 baseColor;\nuniform mediump float gain;\nout vec4 outColor;\nvoid main() { outColor = vec4(baseColor * gain * other, 1.0); }" },
      uniforms: { baseColor: { type: "vec3", value: [1, 0.5, 0] }, gain: { type: "f32", value: 2 }, other: { type: "f32", value: 1 } }
    } as never);
    const built = createCustomShaderMaterial((spec as unknown as { custom: never }).custom);
    try {
      const fragment = globalShaderSource(built.shaderKey)!.fragment;
      expect(fragment).toContain("#define baseColor u_baseColor");
      expect(fragment).toContain("#define gain u_gain");
      expect(fragment).not.toMatch(/uniform vec3 u_baseColor;/);
      expect(fragment).not.toMatch(/uniform float u_gain;/);
      expect(fragment).toContain("uniform float u_other;");
      expect(fragment.indexOf("#define baseColor")).toBeLessThan(fragment.indexOf("uniform vec3 baseColor;"));
    } finally { built.dispose(); }
  });
});
