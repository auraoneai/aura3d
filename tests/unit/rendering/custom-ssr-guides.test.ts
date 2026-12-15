/**
 * 6.0 `a3d_ssr`: `material.custom` fragment stages write per-pixel SSR material guides.
 *
 *  - the ordinary program is unchanged apart from a no-op `a3dWriteSsrMaterial` (one colour output);
 *  - a guide variant (`customSsrShaderKey`) declares the two guide outputs, pins the author output to location 0 and
 *    clears the guides before the author main runs; both link under the reference GLSL compiler;
 *  - the forward pass selects the variant only for opaque WebGL2 draws into a registered SSR target.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createCustomShaderMaterial, withSsrGuideOutputs } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { MockRenderDevice, globalShaderSource, type RenderDevice, type RenderTarget } from "../../../packages/rendering/src";
import { customSsrShaderKeyFor } from "../../../packages/rendering/src/ForwardPass";
import { registerSsrTarget } from "../../../packages/rendering/src/post/SsrMaterialGuides";

const VERTEX = "out vec3 vN;\nout vec3 vW;\nvoid main() { vN = normalMatrix * normal; vW = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = modelViewProjectionMatrix * vec4(position, 1.0); }";
const FRAGMENT = [
  "#include <a3d_ssr>",
  "in vec3 vN;",
  "in vec3 vW;",
  "out vec4 outColor;",
  "uniform float gloss;",
  "void main() {",
  "  a3dWriteSsrMaterial(vN, vW, 1.0 - gloss);",
  "  outColor = vec4(0.2, 0.3, 0.4, 1.0);",
  "}"
].join("\n");
const spec = { glsl: { vertex: VERTEX, fragment: FRAGMENT }, uniforms: { gloss: { type: "f32" as const, value: 0.8 } } };
const glslang = spawnSync("glslangValidator", ["--version"]).status === 0;

function link(vertex: string, fragment: string): { readonly status: number | null; readonly log: string } {
  const dir = mkdtempSync(join(tmpdir(), "a3d-ssr-glsl-"));
  try {
    writeFileSync(join(dir, "p.vert"), vertex);
    writeFileSync(join(dir, "p.frag"), fragment);
    const result = spawnSync("glslangValidator", [join(dir, "p.vert"), join(dir, "p.frag")], { encoding: "utf8" });
    return { status: result.status, log: `${result.stdout}${result.stderr}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function ssrTarget(): RenderTarget {
  const texture = { format: "rgba16f" };
  const target = { colorTexture: texture, colorTextures: [texture, { format: "rgba16f" }, { format: "rgba16f" }], disposed: false } as unknown as RenderTarget;
  registerSsrTarget(target);
  return target;
}

const deviceOn = (kind: "webgl2" | "webgpu", target: RenderTarget | undefined): RenderDevice =>
  ({ kind, getRenderTarget: () => target }) as unknown as RenderDevice;

describe("6.0 a3d_ssr custom-material SSR guides", () => {
  it("keeps the ordinary program single-output with a no-op write, and publishes a guide variant", () => {
    const material = createCustomShaderMaterial(spec);
    try {
      const base = material.sources.glsl!.fragment;
      expect(base).not.toContain("#include");
      expect(base).toContain("void a3dWriteSsrMaterial(");
      expect(base).not.toContain("out vec4 a3dSsrNormalDepth");
      expect(base).not.toContain("a3dSsrAuthorMain");
      expect(material.compile(new MockRenderDevice()).ok).toBe(true);

      const key = (material as { customSsrShaderKey?: string }).customSsrShaderKey!;
      expect(key).toBe(`${material.shaderKey}/ssr`);
      const pair = globalShaderSource(key)!;
      expect(pair.vertex).toContain("vW = (modelMatrix * vec4(position, 1.0)).xyz;");
      expect(pair.fragment).toContain("layout(location = 1) out vec4 a3dSsrNormalDepth;");
      expect(pair.fragment).toContain("layout(location = 2) out vec4 a3dSsrSpecular;");
      expect(pair.fragment).toContain("layout(location = 0) out vec4 outColor;");
      expect(pair.fragment).toMatch(/void main\(\) \{\n {2}a3dSsrNormalDepth = vec4\(0\.0\);\n {2}a3dSsrSpecular = vec4\(0\.0\);\n {2}a3dSsrAuthorMain\(\);\n\}/);
      expect(pair.webgpu).toBeUndefined();
    } finally {
      const key = (material as { customSsrShaderKey?: string }).customSsrShaderKey!;
      material.dispose();
      expect(globalShaderSource(key)).toBeUndefined();
    }
  });

  it.skipIf(!glslang)("both programs link under glslangValidator (with scene fog and shadow receive too)", () => {
    for (const extra of [{}, { fog: true, receiveShadow: true }]) {
      const material = createCustomShaderMaterial({ ...spec, ...extra });
      try {
        const base = link(material.sources.glsl!.vertex, material.sources.glsl!.fragment);
        expect(base.status, base.log).toBe(0);
        const pair = globalShaderSource((material as { customSsrShaderKey?: string }).customSsrShaderKey!)!;
        const variant = link(pair.vertex, pair.fragment);
        expect(variant.status, variant.log).toBe(0);
      } finally {
        material.dispose();
      }
    }
  });

  it("only a stage that includes a3d_ssr gets a variant; an already located output is kept, another location is refused", () => {
    const plain = createCustomShaderMaterial({ glsl: { fragment: "out vec4 outColor;\nvoid main() { outColor = vec4(1.0); }" } });
    expect((plain as { customSsrShaderKey?: string }).customSsrShaderKey).toBeUndefined();
    plain.dispose();
    expect(withSsrGuideOutputs("layout(location = 0) out vec4 c;\nvoid main() { c = vec4(1.0); }")).toContain("layout(location = 0) out vec4 c;");
    expect(withSsrGuideOutputs("layout(location = 1) out vec4 c;\nvoid main() { c = vec4(1.0); }")).toBeUndefined();
    expect(withSsrGuideOutputs("void helper() {}")).toBeUndefined();
  });

  it("the forward pass picks the variant only for opaque WebGL2 draws into an SSR target", () => {
    const material = createCustomShaderMaterial(spec);
    const transparent = createCustomShaderMaterial({ ...spec, transparent: true });
    try {
      const key = (material as { customSsrShaderKey?: string }).customSsrShaderKey!;
      const target = ssrTarget();
      expect(customSsrShaderKeyFor(material, deviceOn("webgl2", target))).toBe(key);
      expect(customSsrShaderKeyFor(material, deviceOn("webgl2", undefined))).toBeUndefined();
      expect(customSsrShaderKeyFor(material, deviceOn("webgl2", { ...target } as RenderTarget))).toBeUndefined();
      expect(customSsrShaderKeyFor(material, deviceOn("webgpu", target))).toBeUndefined();
      expect(customSsrShaderKeyFor(transparent, deviceOn("webgl2", target))).toBeUndefined();
    } finally {
      material.dispose();
      transparent.dispose();
    }
  });
});
