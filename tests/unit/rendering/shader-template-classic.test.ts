import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { createShaderTemplateLibrary } from "../../../packages/engine/src/public/shaderTemplates.js";
import { createCustomShaderMaterial, customMaterialCacheKey } from "../../../packages/engine/src/agent-api/compiler/customMaterial.js";
import { compileShaderTemplate } from "../../../packages/rendering/src/ShaderTemplateCompiler";
import { registerShaderChunk } from "../../../packages/rendering/src/ShaderLibraryCore";

describe("R187-166/167 portable material templates", () => {
  it("indexes the actual classic programs, independent of generated identifiers", async () => {
    const library = createShaderTemplateLibrary();
    const classic = library.templates().filter(template => template.family.startsWith("classic/"));
    expect(classic.map(t => t.family)).toEqual(["classic/basic", "classic/lambert", "classic/phong", "classic/toon"]);
    for (const { name } of classic) {
      const remove = library.patchOutput(name, { glsl: "color.r *= 0.75;", wgsl: "color.r *= 0.75;" });
      const { glsl, wgsl } = await compileShaderTemplate(library, name);
      expect(glsl.fragment).toContain("color.r *= 0.75;");
      expect(wgsl.fragment).toContain("color.r *= 0.75;");
      remove();
    }
  });

  it.runIf(spawnSync("glslangValidator", ["--version"]).status === 0)("compiles both GLSL stages for every family", async () => {
    const library = createShaderTemplateLibrary();
    for (const { name, hooks } of library.templates()) {
      if (hooks.length) library.patchOutput(name, { glsl: "color.r *= 0.75;", wgsl: "color.r *= 0.75;" });
      const { glsl } = await compileShaderTemplate(library, name);
      for (const stage of ["vertex", "fragment"] as const) {
        const result = spawnSync("glslangValidator", ["--stdin", "-S", stage === "vertex" ? "vert" : "frag"],
          { input: glsl[stage], encoding: "utf8" });
        expect(result.status, `${name} ${stage} ${result.stdout} ${result.stderr}`).toBe(0);
      }
    }
  });

  it.runIf(spawnSync("naga", ["--version"]).status === 0)("validates both WGSL stages for every family", async () => {
    const library = createShaderTemplateLibrary();
    const directory = mkdtempSync(join(tmpdir(), "shader-template-"));
    try {
      for (const { name, hooks } of library.templates()) {
        if (hooks.length) library.patchOutput(name, { glsl: "color.r *= 0.75;", wgsl: "color.r *= 0.75;" });
        const { wgsl } = await compileShaderTemplate(library, name);
        for (const stage of ["vertex", "fragment"] as const) {
          const file = join(directory, stage + ".wgsl");
          writeFileSync(file, wgsl[stage]);
          const result = spawnSync("naga", [file], { encoding: "utf8" });
          expect(result.status, `${name} ${stage} ${result.stdout} ${result.stderr}`).toBe(0);
        }
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("keeps GLSL patches out of WGSL, requires twins and keys WGSL overrides", () => {
    registerShaderChunk("r187_pair", "float testValue() { return 0.2; }", "fn testValue() -> f32 { return 0.2; }");
    const spec = {
      glsl: { fragment: "#include <r187_pair>\nout vec4 outColor;\nvoid main() { outColor = vec4(testValue()); }" },
      wgsl: { fragment: "#include <r187_pair>\n@fragment fn fs_main() -> @location(0) vec4f { return vec4f(testValue()); }" },
      patch: { r187_pair: "float testValue() { return 0.3; }" }
    };
    const override = { ...spec, wgslPatch: { r187_pair: "fn testValue() -> f32 { return 0.4; }" } };
    expect(customMaterialCacheKey(spec)).not.toBe(customMaterialCacheKey(override));
    const a = createCustomShaderMaterial(spec);
    const b = createCustomShaderMaterial(override);
    try {
      expect(a.sources.wgsl?.fragment).toContain("fn testValue() -> f32 { return 0.2; }");
      expect(b.sources.wgsl?.fragment).toContain(override.wgslPatch.r187_pair);
    } finally {
      a.dispose();
      b.dispose();
    }
    expect(() => createCustomShaderMaterial({ ...spec, wgsl: { fragment: "#include <r187_missing>" },
      patch: { r187_missing: "float testValue() { return 0.25; }" } })).toThrow(/WGSL include not found: r187_missing/);
  });
});
