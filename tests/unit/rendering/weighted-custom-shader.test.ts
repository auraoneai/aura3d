/**
 * Row 41: custom (portable) shaders join weighted blended transparency. Their fragment stage is wrapped per
 * phase (opaque-depth test, accumulation / revealage of the shader's own final colour). The wrapped GLSL links
 * with glslangValidator and the wrapped WGSL (bindings expanded) validates with naga, and a renderer frame with a
 * custom transparent material takes the weighted path.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { PortableShaderMaterial } from "../../../packages/rendering/src/PortableShaderMaterial";
import { createDefaultShaderLibrary } from "../../../packages/rendering/src/ShaderLibrary";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { weightedPortableGlslFragment, weightedPortableWgslFragment, weightedShaderVariantKey, WeightedPortableShaderError } from "../../../packages/rendering/src/transparency/WeightedPortableShader";

const SOURCES = {
  glsl: {
    vertex: `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_position;
uniform mat4 u_modelViewProjection;
out vec3 v_position;
void main() { v_position = a_position; gl_Position = u_modelViewProjection * vec4(a_position, 1.0); }`,
    fragment: `#version 300 es
precision highp float;
uniform vec3 u_color;
in vec3 v_position;
out vec4 outColor;
void main() {
  float stripe = step(0.5, fract(v_position.x * 4.0));
  if (stripe < 0.0) discard;
  outColor = vec4(u_color * (0.5 + 0.5 * stripe), 0.5);
}`
  },
  wgsl: {
    vertex: `/* @aura3d-bindings */
struct VertexOutput { @builtin(position) position: vec4<f32>, @location(0) local: vec3<f32> };
@vertex fn vs_main(@location(0) position: vec3<f32>) -> VertexOutput {
  var output: VertexOutput;
  let clip = aura.u_modelViewProjection * vec4<f32>(position, 1.0);
  output.position = vec4<f32>(clip.xy, clip.z * 0.5 + clip.w * 0.5, clip.w);
  output.local = position;
  return output;
}`,
    fragment: `/* @aura3d-bindings */
struct VertexOutput { @builtin(position) position: vec4<f32>, @location(0) local: vec3<f32> };
@fragment fn fs_main(input: VertexOutput) -> @location(0) vec4<f32> {
  let stripe = step(0.5, fract(input.local.x * 4.0));
  return vec4<f32>(aura.u_color * (0.5 + 0.5 * stripe), 0.5);
}`
  }
} as const;
const alpha = { blend: true, blendMode: "alpha" as const, depthWrite: false, cullMode: "none" as const };
const hasNaga = spawnSync("naga", ["--version"], { stdio: "ignore" }).status === 0;
const hasGlslang = spawnSync("glslangValidator", ["--version"], { stdio: "ignore" }).status === 0;

describe("weighted custom shaders", () => {
  it("wraps the colour output and refuses stages it cannot rewrite", () => {
    const glsl = weightedPortableGlslFragment(SOURCES.glsl.fragment, "accumulation");
    expect(glsl).toContain("void a3dUserMain()");
    expect(glsl).toContain("a3dWeightedOutput = a3dWeightedAccumulation(outColor.rgb, outColor.a, gl_FragCoord.z);");
    const wgsl = weightedPortableWgslFragment(SOURCES.wgsl.fragment, "revealage");
    expect(wgsl).toContain("fn a3dUserFragment(input: VertexOutput) -> vec4f {");
    expect(wgsl).toContain("if (!a3dWeightedDepthRetains(input.position)) { discard; }");
    expect(() => weightedPortableGlslFragment("#version 300 es\nout vec4 a; out vec4 b;\nvoid main(){ a = vec4(1.0); b = a; }", "accumulation")).toThrow(WeightedPortableShaderError);
    expect(() => weightedPortableGlslFragment("#version 300 es\nout vec4 a;\nvoid main(){ a = vec4(1.0); gl_FragDepth = 0.5; }", "accumulation")).toThrow(/gl_FragDepth/);
    expect(() => weightedPortableWgslFragment("struct O { @location(0) c: vec4f };\n@fragment fn fs_main() -> O { var o: O; return o; }", "accumulation")).toThrow(/location\(0\) vec4/);
    // `@builtin(position)` keeps its attribute on the entry point and drops it on the author's (ordinary) function.
    const positioned = weightedPortableWgslFragment("@fragment fn fs_main(@builtin(position) p: vec4f) -> @location(0) vec4f { return vec4f(p.x); }", "accumulation");
    expect(positioned).toContain("fn a3dUserFragment(p: vec4f) -> vec4f {");
    expect(positioned).toContain("@fragment fn fs_main(@builtin(position) p: vec4f)");
    // A fragment without a position parameter gains one.
    expect(weightedPortableWgslFragment("@fragment fn fs_main() -> @location(0) vec4f { return vec4f(1.0); }", "accumulation"))
      .toContain("@builtin(position) a3dWeightedPosition: vec4f");
  });

  it.runIf(hasGlslang && hasNaga)("compiles both phases: GLSL links with glslang, WGSL validates with naga", () => {
    const library = createDefaultShaderLibrary();
    const material = new PortableShaderMaterial({ shaderLibrary: library, name: "weighted-stripes", sources: SOURCES,
      uniforms: [{ name: "u_color", kind: "vec3", value: [1, 0.3, 0.2] }], renderState: alpha });
    const dir = mkdtempSync(join(tmpdir(), "a3d-oit-custom-"));
    try {
      for (const phase of ["accumulation", "revealage"] as const) {
        const key = weightedShaderVariantKey(library, material.shaderKey, phase);
        const compiled = library.compileSource(key);
        writeFileSync(join(dir, `${phase}.vert`), compiled.vertex);
        writeFileSync(join(dir, `${phase}.frag`), compiled.fragment);
        expect(() => execFileSync("glslangValidator", ["-l", join(dir, `${phase}.vert`), join(dir, `${phase}.frag`)], { encoding: "utf8" })).not.toThrow();
        const pair = library.get(key);
        expect(pair.webgpu?.weighted).toBe(true);
        for (const stage of ["vertex", "fragment"] as const) {
          const file = join(dir, `${phase}-${stage}.wgsl`);
          writeFileSync(file, injectPortableBindings(pair.webgpu![stage], pair.portableBindings ?? []));
          expect(() => execFileSync("naga", [file], { encoding: "utf8" })).not.toThrow();
        }
      }
    } finally { rmSync(dir, { recursive: true, force: true }); material.dispose(); }
  });

  it("draws a custom transparent material in the weighted phases", async () => {
    const library = createDefaultShaderLibrary();
    const flags = createTrustedQrFlags({ A3D_QR_CORE: true, A3D_QR_CORE_GENERATOR: true, A3D_QR_CORE_OUTPUT: false,
      A3D_QR_MATERIALS: false, A3D_QR_LIGHTING: false, A3D_QR_POST: false });
    const renderer = await Renderer.create({ backend: "mock", width: 4, height: 4, qrFlags: flags, shaderLibrary: library });
    const device = renderer.device as MockRenderDevice;
    Object.defineProperty(device.info, "capabilities", { configurable: true, value: [...device.info.capabilities!, "hdr-render-targets", "float-blending"] });
    const custom = new PortableShaderMaterial({ shaderLibrary: library, name: "weighted-custom", sources: SOURCES,
      uniforms: [{ name: "u_color", kind: "vec3", value: [1, 0.3, 0.2] }], renderState: alpha });
    const opaque = new UnlitMaterial({ name: "opaque" });
    const geometry = Geometry.triangle();
    const labels: (string | undefined)[] = [];
    const weighted: string[] = [];
    const draw = device.draw.bind(device);
    vi.spyOn(device, "draw").mockImplementation((command) => {
      labels.push(command.label);
      if (command.uniforms?.has("u_a3dOpaqueDepth")) weighted.push(String(command.label));
      return draw(command);
    });
    try {
      const source = { cameraPolicy: "identity" as const, shadow: false as const, environmentLighting: false as const, transparencyMode: "weighted" as const,
        renderItems: [{ geometry, material: opaque, label: "opaque" }, { geometry, material: custom, label: "custom" }],
        postprocess: { sampleCount: 1, execution: "cpu-deterministic" as const } };
      for (let i = 0; i < 8 && renderer.transparencyDiagnostics?.mode !== "weighted"; i++) { labels.length = 0; weighted.length = 0; renderer.render(source); }
      expect(renderer.transparencyDiagnostics, JSON.stringify(renderer.transparencyDiagnostics)).toEqual({ mode: "weighted" });
      expect(weighted).toEqual(["custom", "custom"]);
      expect(labels).toContain("weighted-transparency-composite");
    } finally { renderer.dispose(); custom.dispose(); opaque.dispose(); geometry.dispose(); }
  });
});
