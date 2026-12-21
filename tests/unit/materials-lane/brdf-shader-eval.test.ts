/**
 * Self-tests of the CPU shader interpreter used by the BRDF reference checks (support/shaderEval.ts): each snippet's
 * expected value is computed by hand, so the lobe tests that rely on the interpreter measure the shader, not it.
 */
import { describe, expect, it } from "vitest";
import { components, ref, shaderModule, vec } from "./support/shaderEval";

describe("shader interpreter (GLSL front end)", () => {
  it("evaluates arithmetic, broadcasting, swizzles and builtins", () => {
    const m = shaderModule(`
      #define K 2.0
      float f(float x) { return clamp(x * K, 0.0, 1.0) + pow(2.0, 3.0); }
      vec3 g(vec3 v) { vec3 r = v.zyx * 2.0; r.xy += vec2(1.0); return r; }
      float h(vec2 a) { return dot(a, a) + length(vec3(3.0, 4.0, 0.0)) + a.y; }
      vec3 sw(vec4 a) { return a.wzy; }
    `, { lang: "glsl" });
    expect(m.call("f", 0.3)).toBeCloseTo(0.6 + 8, 12);
    expect(components(m.call("g", vec(1, 2, 3)))).toEqual([7, 5, 2]);
    expect(m.call("h", vec(1, 2))).toBeCloseTo(5 + 5 + 2, 12);
    expect(components(m.call("sw", vec(1, 2, 3, 4)))).toEqual([4, 3, 2]);
  });

  it("handles control flow, out/inout parameters, structs, overloads, const arrays and matrices", () => {
    const m = shaderModule(`
      struct S { float a; vec3 b; };
      const float table[3] = float[3](1.0, 2.0, 4.0);
      float sum(int n) { float s = 0.0; for (int i = 0; i <= n; i++) { if (i == 1) continue; s += table[i]; } return s; }
      void split(float x, out float lo, inout float acc) { lo = floor(x); acc += x - lo; }
      void fill(inout S s, float v) { s.a = v; s.b = vec3(v, 2.0 * v, 3.0 * v); }
      float over(float x) { return x; }
      float over(vec3 x) { return x.y; }
      vec3 mul(vec3 v) { mat3 m = mat3(1.0, 0.0, 0.0, 0.0, 2.0, 0.0, 1.0, 0.0, 3.0); return m * v; }
      float tern(float x) { return x > 0.5 ? 1.0 : (x < 0.1 ? -1.0 : 0.0); }
      bool inf(float x) { return isinf(x); }
    `, { lang: "glsl" });
    expect(m.call("sum", 2)).toBe(5);
    const lo = ref(0), acc = ref(1);
    m.call("split", 2.75, lo, acc);
    expect(lo.value).toBe(2); expect(acc.value).toBe(1.75);
    const s = ref(m.struct("S"));
    m.call("fill", s, 2);
    expect((s.value as { f: Record<string, unknown> }).f.a).toBe(2);
    expect(components((s.value as unknown as { f: Record<string, never> }).f.b)).toEqual([2, 4, 6]);
    expect(m.call("over", 3)).toBe(3);
    expect(m.call("over", vec(1, 7, 3))).toBe(7);
    // Column-major: columns (1,0,0), (0,2,0), (1,0,3); M*(1,1,1) = (2,2,3).
    expect(components(m.call("mul", vec(1, 1, 1)))).toEqual([2, 2, 3]);
    expect([m.call("tern", 0.9), m.call("tern", 0.05), m.call("tern", 0.3)]).toEqual([1, -1, 0]);
    expect(m.call("inf", 1e30 * 1e300)).toBe(true);
  });

  it("applies #ifdef / #if defined and rounds to binary32 when asked", () => {
    const m = shaderModule(`
      #if defined(A) && !defined(B)
      float pick() { return 1.0; }
      #else
      float pick() { return 2.0; }
      #endif
      float third() { return 1.0 / 3.0; }
    `, { lang: "glsl", defines: { A: 1 }, f32: true });
    expect(m.call("pick")).toBe(1);
    expect(m.call("third")).toBe(Math.fround(1 / 3));
  });
});

describe("shader interpreter (WGSL front end)", () => {
  it("evaluates let/var, select, pointers and struct pointer fields", () => {
    const m = shaderModule(`
      struct L { a: f32, v: vec3f, }
      const T = array<f32, 3>(1.0, 2.0, 4.0);
      fn f(x: f32) -> f32 { let y = x * 2.0; var z = y; z += T[1]; return select(z, -1.0, x < 0.0); }
      fn p(out: ptr<function, f32>, l: ptr<function, L>) { *out = 3.0; (*l).a = 5.0; (*l).v = vec3f(1.0, 2.0, 3.0); }
      fn loop() -> f32 { var s = 0.0; for (var i = 0; i <= 3; i++) { s += f32(i); } return s; }
      fn v(a: vec3f) -> vec3f { return clamp(a, vec3f(0.0), vec3f(1.0)) * vec3<f32>(2.0); }
    `, { lang: "wgsl" });
    expect(m.call("f", 1)).toBe(4);
    expect(m.call("f", -1)).toBe(-1);
    const out = ref(0), l = ref(m.struct("L"));
    m.call("p", out, l);
    expect(out.value).toBe(3);
    expect((l.value as { f: Record<string, unknown> }).f.a).toBe(5);
    expect(m.call("loop")).toBe(6);
    expect(components(m.call("v", vec(-1, 0.5, 3)))).toEqual([0, 1, 2]);
  });
});
