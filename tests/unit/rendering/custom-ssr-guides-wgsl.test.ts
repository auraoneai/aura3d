/**
 * 6.0 `a3d_ssr` on WebGPU: a `material.custom` WGSL twin that includes the chunk gets a guide variant whose fragment
 * entry returns the colour at location 0 and the SSR material guides at locations 1 and 2; the ordinary WGSL program
 * keeps one output. The forward pass selects the variant on WebGPU only when it carries that WGSL program, and the
 * WebGPU device then draws it with all three forward attachments (writesSsrGuides).
 */
import { describe, expect, it } from "vitest";
import { createCustomShaderMaterial, withWgslSsrGuideOutputs } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { globalShaderSource, type RenderDevice, type RenderTarget } from "../../../packages/rendering/src";
import { customSsrShaderKeyFor } from "../../../packages/rendering/src/ForwardPass";
import { registerSsrTarget } from "../../../packages/rendering/src/post/SsrMaterialGuides";
import { A3D_AUTHOR_WGSL_CHUNKS } from "../../../packages/rendering/src/shaders/chunks/author/shadow.wgsl";
import { allProgramSpecs } from "../../../examples/roadster-hours-port/materials";
import { LOOKS } from "../../../examples/roadster-hours-port/look";

const GLSL_FRAGMENT = [
  "#include <a3d_ssr>",
  "in vec3 vW;",
  "out vec4 outColor;",
  "void main() {",
  "  a3dWriteSsrMaterial(vec3(0.0, 1.0, 0.0), vW, 0.3);",
  "  outColor = vec4(1.0);",
  "}"
].join("\n");
const GLSL_VERTEX = "out vec3 vW;\nvoid main() { vW = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = modelViewProjectionMatrix * vec4(position, 1.0); }";
const WGSL_FRAGMENT = [
  "#include <a3d_ssr>",
  "@fragment fn fs_main(@location(0) vWorld: vec3<f32>, @builtin(front_facing) front: bool) -> @location(0) vec4<f32> {",
  "  a3dWriteSsrMaterial(vec3<f32>(0.0, 1.0, 0.0), vWorld, select(0.9, 0.3, front));",
  "  return vec4<f32>(1.0);",
  "}"
].join("\n");

function ssrTarget(): RenderTarget {
  const texture = { format: "rgba16f" };
  const target = { colorTexture: texture, colorTextures: [texture, { format: "rgba16f" }, { format: "rgba16f" }], disposed: false } as unknown as RenderTarget;
  registerSsrTarget(target);
  return target;
}
const deviceOn = (kind: "webgl2" | "webgpu", target: RenderTarget | undefined): RenderDevice =>
  ({ kind, getRenderTarget: () => target }) as unknown as RenderDevice;

describe("6.0 a3d_ssr on WebGPU (WGSL guide variant)", () => {
  it("registers the WGSL chunk with the PBR encoding over aura.u_viewMatrix", () => {
    const chunk = A3D_AUTHOR_WGSL_CHUNKS.a3d_ssr!;
    expect(chunk).toContain("var<private> a3dSsrNormalDepth: vec4<f32>;");
    expect(chunk).toContain("fn a3dWriteSsrMaterial(worldNormal: vec3<f32>, worldPosition: vec3<f32>, roughness: f32)");
    expect(chunk).toContain("fn a3dWriteSsrMaterialPbr(");
    expect(chunk).toContain("aura.u_viewMatrix");
  });

  it("wraps the fragment entry: attributed parameters pass through, a struct or second entry is refused", () => {
    const wrapped = withWgslSsrGuideOutputs("fn helper() {}\n@fragment fn fs_main(@location(0) a: vec3<f32>, @builtin(position) p: vec4<f32>) -> @location(0) vec4f {\n  return vec4f(a, p.x);\n}")!;
    expect(wrapped).toContain("fn a3dSsrAuthorMain(a: vec3<f32>, p: vec4<f32>) -> vec4<f32> {");
    expect(wrapped).toContain("@fragment fn fs_main(@location(0) a: vec3<f32>, @builtin(position) p: vec4<f32>) -> A3dSsrFragmentOutput {");
    expect(wrapped).toContain("let color = a3dSsrAuthorMain(a, p);");
    expect(wrapped).toContain("@location(1) normalDepth: vec4<f32>,");
    expect(wrapped.match(/@fragment/g)).toHaveLength(1);
    expect(withWgslSsrGuideOutputs("@fragment fn fs_main() -> Out { return Out(); }")).toBeUndefined();
    expect(withWgslSsrGuideOutputs("@fragment fn a() -> @location(0) vec4f { return vec4f(1.0); }\n@fragment fn b() -> @location(0) vec4f { return vec4f(0.0); }")).toBeUndefined();
  });

  it("a WGSL twin that includes a3d_ssr gets a WebGPU guide program; one that does not stays WebGL2-only", () => {
    const withTwin = createCustomShaderMaterial({ glsl: { vertex: GLSL_VERTEX, fragment: GLSL_FRAGMENT }, wgsl: { fragment: WGSL_FRAGMENT } });
    const glslOnlyTwin = createCustomShaderMaterial({ glsl: { vertex: GLSL_VERTEX, fragment: GLSL_FRAGMENT }, wgsl: { fragment: WGSL_FRAGMENT.replace("#include <a3d_ssr>\n", "").replace(/  a3dWrite.*\n/, "") } });
    try {
      const target = ssrTarget();
      const key = (withTwin as { customSsrShaderKey?: string }).customSsrShaderKey!;
      expect((withTwin as { customSsrWebGpu?: boolean }).customSsrWebGpu).toBe(true);
      const ordinary = withTwin.sources.wgsl!.fragment;
      expect(ordinary).toContain("-> @location(0) vec4<f32>");
      expect(ordinary).not.toContain("A3dSsrFragmentOutput");
      const variant = globalShaderSource(key)!.webgpu!;
      expect(variant.ssrGuides).toBe(true);
      expect(variant.fragment).toContain("A3dSsrFragmentOutput");
      expect(variant.fragment).toContain("fn a3dWriteSsrMaterialPbr(");
      expect(variant.vertex).toBe(globalShaderSource(withTwin.shaderKey)?.webgpu?.vertex.replace(withTwin.shaderKey, key) ?? variant.vertex);
      // The GLSL twin's reflection binds the view matrix the WGSL chunk reads.
      expect(globalShaderSource(key)!.portableBindings!.some((binding) => binding.name === "u_viewMatrix")).toBe(true);
      expect(customSsrShaderKeyFor(withTwin, deviceOn("webgpu", target))).toBe(key);
      expect(customSsrShaderKeyFor(withTwin, deviceOn("webgpu", undefined))).toBeUndefined();
      expect((glslOnlyTwin as { customSsrWebGpu?: boolean }).customSsrWebGpu).toBe(false);
      expect(customSsrShaderKeyFor(glslOnlyTwin, deviceOn("webgpu", target))).toBeUndefined();
      expect(customSsrShaderKeyFor(glslOnlyTwin, deviceOn("webgl2", target))).toBe((glslOnlyTwin as { customSsrShaderKey?: string }).customSsrShaderKey);
    } finally {
      withTwin.dispose();
      glslOnlyTwin.dispose();
    }
  });

  it("Saltwind's road, sea and terrain publish WebGPU guide programs", () => {
    const guided: string[] = [];
    for (const { name, spec } of allProgramSpecs(Object.values(LOOKS)[0]!)) {
      const material = createCustomShaderMaterial(spec, `rh-port-ssr-wgsl-${name}`);
      try {
        if ((material as { customSsrWebGpu?: boolean }).customSsrWebGpu) {
          guided.push(name);
          const variant = globalShaderSource((material as { customSsrShaderKey?: string }).customSsrShaderKey!)!.webgpu!;
          expect(variant.fragment, name).toMatch(/a3dWriteSsrMaterial(Pbr)?\(/);
          expect(variant.fragment, name).toContain("-> A3dSsrFragmentOutput {");
        }
        expect(Boolean((material as { customSsrWebGpu?: boolean }).customSsrWebGpu), name).toBe(/#include <a3d_ssr>/.test(spec.wgsl?.fragment ?? ""));
      } finally { material.dispose(); }
    }
    expect(guided.length).toBeGreaterThanOrEqual(3);
  });
});
