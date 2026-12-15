import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createDefaultShaderLibrary, DEFAULT_TEXTURED_PBR_SHADER_NAME as physical, DEFAULT_UNLIT_SHADER_NAME as unlit,
  registerShaderChunk, globalShaderWgslChunkSource
} from "../../../packages/rendering/src/ShaderLibrary";
import { compileShaderTemplate } from "../../../packages/rendering/src/ShaderTemplateCompiler";
import { OUTPUT_HOOK_FEATURE } from "../../../packages/rendering/src/ShaderTemplateHooks";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import { createNativeShaderSources } from "../../../packages/rendering/src/WebGPUDevice";
import { UniformsUtils } from "../../../packages/rendering/src/UniformsUtils";
import { Texture } from "../../../packages/rendering/src/Texture";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding";

const tint = { glsl: "color.rgb *= 0.25;", wgsl: "color = vec4f(color.rgb * 0.25, color.a);" };
const digest = (s: string) => createHash("sha256").update(s).digest("hex");

describe("R187-071/166/167 shader templates", () => {
  it("reflects the entire registered catalog and resolves native defaults", async () => {
    const library = createDefaultShaderLibrary();
    const templates = library.templates();
    expect(templates.map(t => t.name)).toEqual(library.names());
    for (const template of templates) {
      expect(template.version).toBe(1);
      expect(template.uniforms.length, template.name).toBeGreaterThan(0);
      const { glsl, wgsl } = await compileShaderTemplate(library, template.name);
      expect(glsl.fragment).not.toContain("#include <");
      expect(glsl.fragment).toContain("void main");
      expect(wgsl.vertex).toContain("@vertex");
      expect(wgsl.fragment).toContain("@fragment");
    }
    expect(library.template(physical).uniforms).toContainEqual(expect.objectContaining({ name: "u_baseColor", type: "vec4" }));
  });

  it("patches only one physical variant, including the native WGSL path, then restores its bytes", () => {
    const a = createDefaultShaderLibrary(), b = createDefaultShaderLibrary();
    const [variant, other] = a.template(physical).variants as readonly [string, string];
    const original = a.compileVariant(physical, variant), sibling = a.compileVariant(physical, other);
    const remove = a.patchOutput(physical, tint, variant);
    const patched = a.compileVariant(physical, variant);
    expect(patched.fragment).toContain(tint.glsl);
    expect(createNativeShaderSources(patched).fragment).toContain(tint.wgsl);
    expect(a.compileVariant(physical, other)).toBe(sibling);
    expect(a.compileSource(physical)).toEqual(b.compileSource(physical));
    expect(b.compileVariant(physical, variant)).toEqual(original);
    remove();
    remove();
    expect(a.compileVariant(physical, variant)).toEqual(original);
    a.replace({ ...a.get(unlit), fragment: a.get(unlit).fragment + "\n// changed" });
    expect(a.compileVariant(physical, other)).toBe(sibling);
    a.replace({ ...a.get(physical), fragment: a.get(physical).fragment + "\n// changed" });
    expect(a.compileVariant(physical, other)).not.toBe(sibling);
  });

  it.each(["lit", "unlit"] as const)("keys both generated %s backends by the scoped extension", lighting => {
    const library = createDefaultShaderLibrary(), name = lighting === "lit" ? physical : unlit;
    library.patchOutput(name, tint);
    for (const target of ["glsl300es", "wgsl"] as const) {
      const features = normalizeProgramFeatures({ lighting, target });
      const original = generateProgramImpl(features);
      const patched = generateProgramImpl({ ...features, features: { [OUTPUT_HOOK_FEATURE]: library.outputFeature(name)! } });
      expect(patched.key).not.toBe(original.key);
      expect(patched.fragment).toContain(target === "wgsl" ? tint.wgsl : tint.glsl);
    }
  });

  it("overrides nested paired chunks per compile and rejects cycles or missing twins", () => {
    const library = createDefaultShaderLibrary();
    const [variant] = library.template(physical).variants;
    library.registerChunk("inner", tint.glsl, tint.wgsl);
    const nested = "#include <inner>";
    library.registerChunk("outer", nested, nested);
    library.patchOutput(physical, { glsl: "#include <outer>", wgsl: "#include <outer>" }, variant);
    const a = library.compileVariant(physical, variant!);
    const b = library.compileVariant(physical, variant!, {
      includes: new Map([["inner", "color *= 0.125;"]]), wgslIncludes: new Map([["inner", "color *= 0.125;"]])
    });
    expect(digest(a.fragment)).not.toEqual(digest(b.fragment));
    expect(digest(createNativeShaderSources(a).fragment)).not.toEqual(digest(createNativeShaderSources(b).fragment));
    expect(library.compileVariant(physical, variant!)).toBe(a);
    expect(() => library.compileVariant(physical, variant!, { wgslIncludes: new Map([["inner", "#include <outer>"]]) }))
      .toThrow(/outer -> inner -> outer/);
    registerShaderChunk("r187_only_glsl", tint.glsl);
    expect(globalShaderWgslChunkSource("r187_only_glsl")).toBeUndefined();
    expect(() => library.compileVariant(physical, variant!, { wgslIncludes: new Map([["inner", "#include <r187_only_glsl>"]]) }))
      .toThrow(/r187_only_glsl/);
  });
});

describe("R187-073/169 uniform ownership", () => {
  it("copies nested fields and typed array views while borrowing texture identities", () => {
    const texture = new Texture({ width: 1, height: 1, data: new Uint8Array([0, 0, 0, 255]) });
    const binding = new TextureBinding({ name: "tex", texture });
    const values = new Float32Array([0, 1, 2, 3]);
    const source = { weights: [{ data: values.subarray(1, 3), binding, texture }], gain: 1 };
    const clone = UniformsUtils.clone(source);
    const merged = UniformsUtils.merge([source, { gain: 2, flags: new Uint32Array([1]) }], "replace");
    merged.weights[0]!.data[0] = 8;
    clone.weights[0]!.data[1] = 9;
    expect(Array.from(values)).toEqual([0, 1, 2, 3]);
    expect(merged.gain).toBe(2);
    expect(clone.weights[0]!.binding).toBe(binding);
    expect(merged.weights[0]!.texture).toBe(texture);
    clone.weights.length = 0;
    expect(merged.weights[0]!.binding.validate().ok).toBe(true);
    texture.dispose();
  });

  it("checks complete shapes and never concatenates arrays or coerces element types", () => {
    expect(UniformsUtils.merge([{ a: [1] }, { a: [2] }], "keep").a).toEqual([1]);
    expect(UniformsUtils.merge([{ a: [1] }, { a: [2] }], "replace").a).toEqual([2]);
    expect(() => UniformsUtils.merge([{ a: 1 }, { a: 1 }])).toThrow(/Duplicate/);
    expect(() => UniformsUtils.merge([{ a: [1] }, { a: [1, 2] }], "replace")).toThrow(/Incompatible/);
    expect(() => UniformsUtils.merge([{ a: { x: new Float32Array(3) } }, { a: { x: new Int32Array(3) } }], "keep")).toThrow(/Incompatible/);
  });
});
