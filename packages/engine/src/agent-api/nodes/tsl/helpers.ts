/**
 * r187 parity (s12) — shader functions the TSL emitters declare when a node needs more than one expression. Each is
 * written once per language from its definition; a stage declares only the ones it uses.
 */

export type TslHelperName = "hash" | "inverse2" | "inverse3" | "inverse4";

/**
 * `hash`: the bits of the 32-bit float seed through an integer mixer, the top 24 bits scaled to 0..1 (see
 * `tslHashValue` in `ir.ts` for the CPU form). The zero test makes -0.0 and +0.0 one seed. Unsigned addition and
 * multiplication wrap modulo 2^32 in both languages.
 *
 * `inverse2/3/4` (WGSL only: GLSL ES 3.00 has `inverse`): the adjugate divided by the determinant. For 4 x 4 the
 * cofactors are built from the six 2 x 2 minors of the two upper and the two lower rows (Laplace expansion).
 */
const SOURCES: Readonly<Record<TslHelperName, { readonly glsl?: string; readonly wgsl: string }>> = {
  hash: {
    glsl: [
      "float tslHash(float seed) {",
      "  uint h = (seed == 0.0 ? 0u : floatBitsToUint(seed)) + 0x9e3779b9u;",
      "  h ^= h >> 16u; h *= 0x7feb352du; h ^= h >> 15u; h *= 0x846ca68bu; h ^= h >> 16u;",
      "  return float(h >> 8u) / 16777216.0;",
      "}"
    ].join("\n"),
    wgsl: [
      "fn tslHash(seed: f32) -> f32 {",
      "  var h: u32 = select(bitcast<u32>(seed), 0u, seed == 0.0) + 0x9e3779b9u;",
      "  h ^= h >> 16u; h *= 0x7feb352du; h ^= h >> 15u; h *= 0x846ca68bu; h ^= h >> 16u;",
      "  return f32(h >> 8u) / 16777216.0;",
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
