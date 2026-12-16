import { graphMathSources } from "../../materials/graphAdapter.js";
/**
 * r187 parity (s12) — shader functions the TSL emitters declare when a node needs more than one expression. Each is
 * written once per language from its definition; a stage declares only the ones it uses.
 */

export type TslHelperName =
  | "modInt" | "hash" | "inverse2" | "inverse3" | "inverse4"
  | "packUnorm4x8" | "unpackUnorm4x8" | "packSnorm4x8" | "unpackSnorm4x8"
  | "countOneBitsU" | "countOneBitsI"
  | "countLeadingZerosU" | "countLeadingZerosI"
  | "countTrailingZerosU" | "countTrailingZerosI";

/**
 * `hash`: the bits of the 32-bit float seed through an integer mixer, the top 24 bits scaled to 0..1 (see
 * `tslHashValue` in `ir.ts` for the CPU form). The zero test makes -0.0 and +0.0 one seed. Unsigned addition and
 * multiplication wrap modulo 2^32 in both languages.
 *
 * `inverse2/3/4` (WGSL only: GLSL ES 3.00 has `inverse`): the adjugate divided by the determinant. For 4 x 4 the
 * cofactors are built from the six 2 x 2 minors of the two upper and the two lower rows (Laplace expansion).
 *
 * `pack*4x8` / `count*Bits/Zeros` (GLSL ES 3.00 only: WGSL has native builtins; GLSL ES 3.00 lacks ES 3.10 bitfield ops).
 */
const SOURCES: Readonly<Record<TslHelperName, { readonly glsl?: string; readonly wgsl?: string }>> = {
  ...graphMathSources,
  packUnorm4x8: {
    glsl: [
      "uint tslPackUnorm4x8(vec4 v) {",
      "  uvec4 u = uvec4(round(clamp(v, 0.0, 1.0) * 255.0));",
      "  return u.x | (u.y << 8u) | (u.z << 16u) | (u.w << 24u);",
      "}"
    ].join("\n")
  },
  unpackUnorm4x8: {
    glsl: [
      "vec4 tslUnpackUnorm4x8(uint p) {",
      "  return vec4(float(p & 255u), float((p >> 8u) & 255u), float((p >> 16u) & 255u), float((p >> 24u) & 255u)) / 255.0;",
      "}"
    ].join("\n")
  },
  packSnorm4x8: {
    glsl: [
      "uint tslPackSnorm4x8(vec4 v) {",
      "  ivec4 s = ivec4(round(clamp(v, -1.0, 1.0) * 127.0));",
      "  uvec4 u = uvec4(s) & 255u;",
      "  return u.x | (u.y << 8u) | (u.z << 16u) | (u.w << 24u);",
      "}"
    ].join("\n")
  },
  unpackSnorm4x8: {
    glsl: [
      "vec4 tslUnpackSnorm4x8(uint p) {",
      "  ivec4 s = ivec4(int(p << 24u) >> 24, int((p << 16u)) >> 24, int((p << 8u)) >> 24, int(p) >> 24);",
      "  return max(vec4(s) / 127.0, vec4(-1.0));",
      "}"
    ].join("\n")
  },
  countOneBitsU: {
    glsl: [
      "uint tslCountOneBitsU(uint x) {",
      "  x = x - ((x >> 1u) & 0x55555555u);",
      "  x = (x & 0x33333333u) + ((x >> 2u) & 0x33333333u);",
      "  x = (x + (x >> 4u)) & 0x0f0f0f0fu;",
      "  return (x * 0x01010101u) >> 24u;",
      "}"
    ].join("\n")
  },
  countOneBitsI: {
    glsl: [
      "int tslCountOneBitsI(int v) {",
      "  uint x = uint(v);",
      "  x = x - ((x >> 1u) & 0x55555555u);",
      "  x = (x & 0x33333333u) + ((x >> 2u) & 0x33333333u);",
      "  x = (x + (x >> 4u)) & 0x0f0f0f0fu;",
      "  return int((x * 0x01010101u) >> 24u);",
      "}"
    ].join("\n")
  },
  countLeadingZerosU: {
    glsl: [
      "uint tslCountLeadingZerosU(uint x) {",
      "  if (x == 0u) return 32u;",
      "  uint n = 0u;",
      "  if ((x & 0xffff0000u) == 0u) { n += 16u; x <<= 16u; }",
      "  if ((x & 0xff000000u) == 0u) { n += 8u; x <<= 8u; }",
      "  if ((x & 0xf0000000u) == 0u) { n += 4u; x <<= 4u; }",
      "  if ((x & 0xc0000000u) == 0u) { n += 2u; x <<= 2u; }",
      "  if ((x & 0x80000000u) == 0u) { n += 1u; }",
      "  return n;",
      "}"
    ].join("\n")
  },
  countLeadingZerosI: {
    glsl: [
      "int tslCountLeadingZerosI(int v) {",
      "  uint x = uint(v);",
      "  if (x == 0u) return 32;",
      "  int n = 0;",
      "  if ((x & 0xffff0000u) == 0u) { n += 16; x <<= 16u; }",
      "  if ((x & 0xff000000u) == 0u) { n += 8; x <<= 8u; }",
      "  if ((x & 0xf0000000u) == 0u) { n += 4; x <<= 4u; }",
      "  if ((x & 0xc0000000u) == 0u) { n += 2; x <<= 2u; }",
      "  if ((x & 0x80000000u) == 0u) { n += 1; }",
      "  return n;",
      "}"
    ].join("\n")
  },
  countTrailingZerosU: {
    glsl: [
      "uint tslCountTrailingZerosU(uint x) {",
      "  if (x == 0u) return 32u;",
      "  uint n = 0u;",
      "  if ((x & 0x0000ffffu) == 0u) { n += 16u; x >>= 16u; }",
      "  if ((x & 0x000000ffu) == 0u) { n += 8u; x >>= 8u; }",
      "  if ((x & 0x0000000fu) == 0u) { n += 4u; x >>= 4u; }",
      "  if ((x & 0x00000003u) == 0u) { n += 2u; x >>= 2u; }",
      "  if ((x & 0x00000001u) == 0u) { n += 1u; }",
      "  return n;",
      "}"
    ].join("\n")
  },
  countTrailingZerosI: {
    glsl: [
      "int tslCountTrailingZerosI(int v) {",
      "  uint x = uint(v);",
      "  if (x == 0u) return 32;",
      "  int n = 0;",
      "  if ((x & 0x0000ffffu) == 0u) { n += 16; x >>= 16u; }",
      "  if ((x & 0x000000ffu) == 0u) { n += 8; x >>= 8u; }",
      "  if ((x & 0x0000000fu) == 0u) { n += 4; x >>= 4u; }",
      "  if ((x & 0x00000003u) == 0u) { n += 2; x >>= 2u; }",
      "  if ((x & 0x00000001u) == 0u) { n += 1; }",
      "  return n;",
      "}"
    ].join("\n")
  },
  inverse2: {
    wgsl: [
      "fn tslInverse2(m: mat2x2<f32>) -> mat2x2<f32> {",
      "  let d = m[0][0] * m[1][1] - m[1][0] * m[0][1];",
      "  return mat2x2<f32>(m[1][1], -m[0][1], -m[1][0], m[0][0]) * (1.0 / d);",
      "}"
    ].join("\n")
  },
  inverse3: {
    wgsl: [
      "fn tslInverse3(m: mat3x3<f32>) -> mat3x3<f32> {",
      "  let c0 = cross(m[1], m[2]);",
      "  let c1 = cross(m[2], m[0]);",
      "  let c2 = cross(m[0], m[1]);",
      "  let d = dot(m[0], c0);",
      "  return transpose(mat3x3<f32>(c0, c1, c2)) * (1.0 / d);",
      "}"
    ].join("\n")
  },
  inverse4: {
    wgsl: [
      "fn tslInverse4(m: mat4x4<f32>) -> mat4x4<f32> {",
      "  let a0 = m[0]; let a1 = m[1]; let a2 = m[2]; let a3 = m[3];",
      "  let s0 = a0.x * a1.y - a1.x * a0.y; let s1 = a0.x * a2.y - a2.x * a0.y; let s2 = a0.x * a3.y - a3.x * a0.y;",
      "  let s3 = a1.x * a2.y - a2.x * a1.y; let s4 = a1.x * a3.y - a3.x * a1.y; let s5 = a2.x * a3.y - a3.x * a2.y;",
      "  let c5 = a2.z * a3.w - a3.z * a2.w; let c4 = a1.z * a3.w - a3.z * a1.w; let c3 = a1.z * a2.w - a2.z * a1.w;",
      "  let c2 = a0.z * a3.w - a3.z * a0.w; let c1 = a0.z * a2.w - a2.z * a0.w; let c0 = a0.z * a1.w - a1.z * a0.w;",
      "  let d = s0 * c5 - s1 * c4 + s2 * c3 + s3 * c2 - s4 * c1 + s5 * c0;",
      "  return mat4x4<f32>(",
      "    vec4<f32>(a1.y * c5 - a2.y * c4 + a3.y * c3, -a0.y * c5 + a2.y * c2 - a3.y * c1, a0.y * c4 - a1.y * c2 + a3.y * c0, -a0.y * c3 + a1.y * c1 - a2.y * c0),",
      "    vec4<f32>(-a1.x * c5 + a2.x * c4 - a3.x * c3, a0.x * c5 - a2.x * c2 + a3.x * c1, -a0.x * c4 + a1.x * c2 - a3.x * c0, a0.x * c3 - a1.x * c1 + a2.x * c0),",
      "    vec4<f32>(a1.w * s5 - a2.w * s4 + a3.w * s3, -a0.w * s5 + a2.w * s2 - a3.w * s1, a0.w * s4 - a1.w * s2 + a3.w * s0, -a0.w * s3 + a1.w * s1 - a2.w * s0),",
      "    vec4<f32>(-a1.z * s5 + a2.z * s4 - a3.z * s3, a0.z * s5 - a2.z * s2 + a3.z * s1, -a0.z * s4 + a1.z * s2 - a3.z * s0, a0.z * s3 - a1.z * s1 + a2.z * s0)",
      "  ) * (1.0 / d);",
      "}"
    ].join("\n")
  }
};

/** Declarations for the helpers a stage used, in a fixed order so the output is deterministic. */
export function tslHelperDeclarations(used: ReadonlySet<TslHelperName>, language: "glsl" | "wgsl"): string[] {
  return (Object.keys(SOURCES) as TslHelperName[])
    .filter((name) => used.has(name))
    .map((name) => SOURCES[name][language])
    .filter((source): source is string => source !== undefined);
}
