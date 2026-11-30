/**
 * r187 parity (s12) — shader functions the TSL emitters declare when a node needs more than one expression. Each is
 * written once per language from its definition; a stage declares only the ones it uses.
 */

export type TslHelperName = "hash";

/**
 * `hash`: the bits of the 32-bit float seed through an integer mixer, the top 24 bits scaled to 0..1 (see
 * `tslHashValue` in `ir.ts` for the CPU form). The zero test makes -0.0 and +0.0 one seed. Unsigned addition and
 * multiplication wrap modulo 2^32 in both languages.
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
  }
};

/** Declarations for the helpers a stage used, in a fixed order so the output is deterministic. */
export function tslHelperDeclarations(used: ReadonlySet<TslHelperName>, language: "glsl" | "wgsl"): string[] {
  return (Object.keys(SOURCES) as TslHelperName[])
    .filter((name) => used.has(name))
    .map((name) => SOURCES[name][language])
    .filter((source): source is string => source !== undefined);
}
