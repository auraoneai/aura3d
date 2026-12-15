import { describe, expect, it } from "vitest";
import { packPostWgslUniforms, PostGlslTranslationError, translatePostFragmentToWgsl } from "../../../packages/rendering/src/post/PostGlslToWgsl";

/*
 * three.js r187 parity (s10): a custom post pass is written once in GLSL and the WebGPU chain draws WGSL generated
 * from it. These tests check the generated module's interface (bindings, uniform slots, entry point) and the
 * translation of each GLSL construct. That the module compiles and draws the right pixels on a WebGPU device is
 * checked in tests/browser/parity-post-webgpu.spec.ts.
 */

const body = (glsl: string): string => translatePostFragmentToWgsl(glsl).wgsl;

describe("GLSL to WGSL for custom post passes: module interface", () => {
  it("emits the fullscreen-pass bind convention and an fs_main entry point that returns outColor", () => {
    const result = translatePostFragmentToWgsl("void main() { outColor = texture(u_color, v_uv); }");
    expect(result.entryPoint).toBe("fs_main");
    expect(result.wgsl).toContain("@group(0) @binding(0) var<uniform> a3d_u: A3dPassUniforms;");
    expect(result.wgsl).toContain("@group(0) @binding(1) var a3d_sampler: sampler;");
    expect(result.wgsl).toContain("@group(0) @binding(2) var u_color: texture_2d<f32>;");
    expect(result.wgsl).toContain("fn fs_main(@builtin(position) a3d_position: vec4<f32>, @location(0) a3d_vertexUv: vec2<f32>) -> @location(0) vec4<f32>");
    expect(result.wgsl).toContain("return a3d_out0;");
    expect(result.slots).toBe(2);
    expect(result.textures).toEqual([{ name: "u_color", dimension: "2d", binding: 2, builtin: true, index: -1 }]);
  });

  it("gives each declared uniform one vec4 slot after the header, in declaration order", () => {
    const result = translatePostFragmentToWgsl(`
      uniform float u_gain; uniform vec3 u_tint; uniform int u_mode; uniform bool u_on; uniform vec2 u_dir;
      void main() { outColor = vec4(u_tint * u_gain, u_on ? 1.0 : float(u_mode)) + vec4(u_dir, 0.0, 0.0); }`);
    expect(result.uniforms).toEqual([
      { name: "u_gain", type: "float", slot: 2 }, { name: "u_tint", type: "vec3", slot: 3 }, { name: "u_mode", type: "int", slot: 4 },
      { name: "u_on", type: "bool", slot: 5 }, { name: "u_dir", type: "vec2", slot: 6 }
    ]);
    expect(result.slots).toBe(7);
    expect(result.wgsl).toContain("struct A3dPassUniforms { values: array<vec4<f32>, 7>, };");
    expect(result.wgsl).toContain("a3d_u.values[3].xyz");
    expect(result.wgsl).toContain("i32(a3d_u.values[4].x)");
    expect(result.wgsl).toContain("(a3d_u.values[5].x != 0.0)");
  });

  it("binds only the engine inputs the source reads, then app samplers in declaration order", () => {
    const result = translatePostFragmentToWgsl(`
      uniform sampler2D u_noise; uniform sampler3D u_lut; uniform sampler2D u_unused;
      void main() {
        float z = texture(u_depthLinear, v_uv).r;
        outColor = texture(u_lut, texture(u_noise, v_uv).rgb) * z;
      }`);
    expect(result.textures).toEqual([
      { name: "u_color", dimension: "2d", binding: 2, builtin: true, index: -1 },
      { name: "u_depthLinear", dimension: "2d", binding: 3, builtin: true, index: -1 },
      { name: "u_noise", dimension: "2d", binding: 4, builtin: false, index: 0 },
      { name: "u_lut", dimension: "3d", binding: 5, builtin: false, index: 1 }
    ]);
    expect(result.wgsl).toContain("@group(0) @binding(5) var u_lut: texture_3d<f32>;");
    expect(result.wgsl).not.toContain("u_unused");
    expect(result.wgsl).not.toContain("u_velocity");
  });

  it("keeps GLSL orientation: v_uv and gl_FragCoord are bottom-left, and render-target samples flip their rows", () => {
    const wgsl = body("uniform sampler2D u_tex; void main() { outColor = texture(u_color, v_uv) + texture(u_tex, v_uv) + vec4(gl_FragCoord.xy, 0.0, 0.0); }");
    expect(wgsl).toContain("a3d_uv = vec2<f32>(a3d_vertexUv.x, 1.0 - a3d_vertexUv.y);");
    expect(wgsl).toContain("a3d_u.values[1].y - a3d_position.y");
    // The engine colour input is always a render target (flip 1.0); an app texture flips by its bit of the mask.
    expect(wgsl).toContain("textureSampleLevel(u_color, a3d_sampler, a3d_flipUv(a3d_uv, 1.0), 0.0)");
    expect(wgsl).toContain("textureSampleLevel(u_tex, a3d_sampler, a3d_flipUv(a3d_uv, a3d_flipBit(0u)), 0.0)");
  });

  it("returns a struct with one location per colour output for a multiple-render-target pass", () => {
    const result = translatePostFragmentToWgsl(`
      layout(location = 1) out vec4 outNormal;
      layout(location = 2) out vec4 outExtra;
      void main() { outColor = vec4(1.0); outNormal = vec4(0.0, 0.0, 1.0, 1.0); outExtra = vec4(0.5); }`);
    expect(result.outputs).toEqual(["outNormal", "outExtra"]);
    expect(result.wgsl).toContain("struct A3dPassOutput { @location(0) c0: vec4<f32>, @location(1) c1: vec4<f32>, @location(2) c2: vec4<f32>, };");
    expect(result.wgsl).toContain("return A3dPassOutput(a3d_out0, a3d_out1, a3d_out2);");
  });

  it("accepts a source that repeats the engine declarations", () => {
    const result = translatePostFragmentToWgsl(`
      precision highp float;
      uniform sampler2D u_color; uniform vec2 u_texelSize; in vec2 v_uv; out vec4 outColor;
      void main() { outColor = texture(u_color, v_uv + u_texelSize); }`);
    expect(result.uniforms).toEqual([]);
    expect(result.textures.map((texture) => texture.name)).toEqual(["u_color"]);
  });
});

describe("GLSL to WGSL for custom post passes: language constructs", () => {
  it("translates functions, overloads and out / inout parameters", () => {
    const wgsl = body(`
      float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
      vec3 luma(vec3 c, float k) { return c * k; }
      void split(in vec3 c, out float lo, inout float hi) { lo = min(c.r, c.g); hi = max(hi, c.b); }
      void main() { vec3 c = texture(u_color, v_uv).rgb; float lo; float hi = 0.0; split(luma(c, 2.0), lo, hi); outColor = vec4(lo, hi, luma(c), 1.0); }`);
    expect(wgsl).toContain("fn luma_g(c_in: vec3<f32>) -> f32 {");
    expect(wgsl).toContain("fn luma_g1(c_in: vec3<f32>, k_in: f32) -> vec3<f32> {");
    expect(wgsl).toContain("fn split_g(c_in: vec3<f32>, lo: ptr<function, f32>, hi: ptr<function, f32>) {");
    expect(wgsl).toContain("(*hi) = max((*hi), c.z);");
    expect(wgsl).toContain("split_g(luma_g1(c, 2.0), &lo, &hi);");
  });

  it("passes a sampler to a function together with its row-flip flag", () => {
    const wgsl = body("vec4 tap(sampler2D t, vec2 uv) { return texture(t, uv); } uniform sampler2D u_a; void main() { outColor = tap(u_color, v_uv) + tap(u_a, v_uv); }");
    expect(wgsl).toContain("fn tap_g(t: texture_2d<f32>, t_flip: f32, uv_in: vec2<f32>) -> vec4<f32> {");
    expect(wgsl).toContain("tap_g(u_color, 1.0, a3d_uv)");
    expect(wgsl).toContain("tap_g(u_a, a3d_flipBit(0u), a3d_uv)");
  });

  it("turns for loops into loop / continuing so continue still runs the step", () => {
    const wgsl = body("void main() { vec3 a = vec3(0.0); for (int i = 0; i < 4; i++) { if (i == 2) continue; a += vec3(float(i)); } outColor = vec4(a, 1.0); }");
    expect(wgsl).toMatch(/var i: i32 = 0;\s+loop \{\s+if \(!\(\(i < 4\)\)\) \{ break; \}/);
    expect(wgsl).toMatch(/continuing \{\s+i\+\+;\s+\}/);
    expect(wgsl).toContain("continue;");
  });

  it("translates while and do-while loops", () => {
    const wgsl = body("void main() { float x = 0.0; while (x < 1.0) { x += 0.5; } do { x -= 0.25; } while (x > 0.0); outColor = vec4(x); }");
    expect(wgsl).toContain("while ((x < 1.0)) {");
    expect(wgsl).toContain("break if (!((x > 0.0)));");
  });

  it("writes a multi-component swizzle assignment one component at a time", () => {
    const wgsl = body("void main() { vec4 c = texture(u_color, v_uv); c.rg = c.gr; c.rgb *= 0.5; c.a = 1.0; outColor = c; }");
    expect(wgsl).toMatch(/let a3d_t0: vec2<f32> = c\.yx;\s+c\.x = a3d_t0\.x;\s+c\.y = a3d_t0\.y;/);
    expect(wgsl).toMatch(/let a3d_t1: vec3<f32> = \(c\.xyz \* 0\.5\);/);
    expect(wgsl).toContain("c.w = 1.0;");
  });

  it("maps the ternary operator, mod, atan, mix with a bool, comparisons and derivative functions", () => {
    const wgsl = body(`void main() {
      vec2 p = v_uv; float a = atan(p.y, p.x); float m = mod(a, 2.0);
      vec3 c = mix(vec3(0.0), vec3(1.0), p.x > 0.5);
      bvec3 lt = lessThan(c, vec3(0.5));
      float s = p.x > 0.5 ? 1.0 : 0.0;
      outColor = vec4(c * m + dFdx(p.x) + dFdy(p.y) + inversesqrt(s + 1.0), any(lt) ? 1.0 : 0.0); }`);
    expect(wgsl).toContain("atan2(p.y, p.x)");
    expect(wgsl).toContain("(a - 2.0 * floor(a / 2.0))");
    expect(wgsl).toContain("select(vec3<f32>(0.0), vec3<f32>(1.0), (p.x > 0.5))");
    expect(wgsl).toContain("(c < vec3<f32>(0.5))");
    expect(wgsl).toContain("select(0.0, 1.0, (p.x > 0.5))");
    expect(wgsl).toContain("dpdx(p.x)");
    expect(wgsl).toContain("(-dpdy(p.y))");
    expect(wgsl).toContain("inverseSqrt(");
  });

  it("expands object-like and function-like macros and const arrays", () => {
    const wgsl = body(`
      #define TAPS 3
      #define SAT(x) clamp(x, 0.0, 1.0)
      const float W[3] = float[3](0.25, 0.5, 0.25);
      void main() { float s = 0.0; for (int i = 0; i < TAPS; i++) { s += W[i]; } outColor = vec4(SAT(s * 2.0)); }`);
    expect(wgsl).toContain("const W: array<f32, 3> = array<f32, 3>(0.25, 0.5, 0.25);");
    expect(wgsl).toContain("(i < 3)");
    expect(wgsl).toContain("clamp((s * 2.0), 0.0, 1.0)");
  });

  it("converts numbers and constructors: int literals stay int, mixed constructors convert their parts", () => {
    const wgsl = body("void main() { int n = 3; float f = float(n) * 2.; vec2 q = vec2(n, 1); ivec2 t = ivec2(gl_FragCoord.xy); mat2 r = mat2(1.0); outColor = vec4(q * f, r[0].x, texelFetch(u_color, t, 0).a); }");
    expect(wgsl).toContain("var n: i32 = 3;");
    expect(wgsl).toContain("f32(n) * 2.");
    expect(wgsl).toContain("vec2<f32>(f32(n), f32(1))");
    expect(wgsl).toContain("mat2x2<f32>(vec2<f32>(1.0, 0.0), vec2<f32>(0.0, 1.0))");
    expect(wgsl).toContain("textureLoad(u_color, a3d_flipTexel(t, i32(textureDimensions(u_color, 0).y), 1.0), 0)");
  });

  it("renames identifiers that are reserved in WGSL", () => {
    const wgsl = body("void main() { float target = 1.0; float filter = 0.5; outColor = vec4(target * filter); }");
    expect(wgsl).toContain("var target_g: f32 = 1.0;");
    expect(wgsl).toContain("var filter_g: f32 = 0.5;");
  });

  it.each([
    ["a struct", "struct Lobe { float w; }; void main() { outColor = vec4(1.0); }", /structs are not supported/],
    ["a switch", "void main() { switch (1) { default: break; } outColor = vec4(1.0); }", /switch is not supported/],
    ["conditional compilation", "#ifdef FOO\n#endif\nvoid main() { outColor = vec4(1.0); }", /#ifdef is not supported/],
    ["an oversized matrix array", "uniform mat4 u_m[256]; void main() { outColor = vec4(1.0); }", /exceeds the post uniform buffer/],
    ["a missing main", "float f() { return 1.0; }", /needs a `void main\(\)`/],
    ["an unknown function", "void main() { outColor = vec4(noise1(1.0)); }", /function noise1 is not supported/],
    ["an unknown identifier", "void main() { outColor = vec4(u_missing); }", /unknown identifier u_missing/]
  ])("rejects %s with a PostGlslTranslationError that names the construct", (_label, glsl, message) => {
    expect(() => translatePostFragmentToWgsl(glsl)).toThrowError(PostGlslTranslationError);
    expect(() => translatePostFragmentToWgsl(glsl)).toThrowError(message);
  });
});

describe("packPostWgslUniforms", () => {
  it("writes the header and each declared uniform into its slot, ignoring undeclared keys", () => {
    const translation = translatePostFragmentToWgsl("uniform float u_gain; uniform vec3 u_tint; uniform bool u_on; void main() { outColor = vec4(u_tint * u_gain, u_on ? 1.0 : 0.0); }");
    const data = packPostWgslUniforms(translation, { u_tint: [1, 0.5, 0.25], u_gain: 0.75, u_on: true, u_other: 9 }, { texelSize: [1 / 64, 1 / 32], timeSeconds: 2, flipMask: 5 });
    expect(Array.from(data)).toEqual([1 / 64, 1 / 32, 2, 5, 64, 32, 0, 0, 0.75, 0, 0, 0, 1, 0.5, 0.25, 0, 1, 0, 0, 0]);
    const scaled = packPostWgslUniforms(translation, {}, { texelSize: [1 / 64, 1 / 32], timeSeconds: 0, flipMask: 0, outputSize: [32, 16] });
    expect(Array.from(scaled.slice(4, 6))).toEqual([32, 16]);
  });

  it("leaves a missing or non-finite value at zero", () => {
    const translation = translatePostFragmentToWgsl("uniform float u_a; uniform float u_b; void main() { outColor = vec4(u_a + u_b); }");
    const data = packPostWgslUniforms(translation, { u_a: Number.NaN }, { texelSize: [1, 1], timeSeconds: 0, flipMask: 0 });
    expect(Array.from(data.slice(8))).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });
});
