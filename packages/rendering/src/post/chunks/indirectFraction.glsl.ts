import { trackStockFeature } from "../../materials/stockRecord";
/**
 * `prd03.indirectFraction` — C-02 chunk + feature writing the §6.3
 * indirect-fraction into `color0.a` (PRD-03 §6.3).
 *
 * The forward shader computes `a3dColor = direct + indirect + emissive`; this
 * chunk's `fragment:end` hook computes
 * `f_ind = clamp(luminance(indirectDiffuse + indirectSpecular) /
 * max(luminance(a3dColor), 1e-4), 0, 1)` so S2's apply can do
 * `mix(1.0, aoMB, f_ind)` — ambient-dominated pixels get full occlusion while
 * emissive, sky and direct-lit pixels stay untouched.
 *
 * Tagged encoding: the alpha written is `AO_INDIRECT_FRACTION_TAG + f_ind`
 * (∈ [2, 3]) so the S2 apply can tell generated-program pixels (which carry
 * f_ind) from legacy shaderKey draws, custom shaders and the clear (alpha
 * ≤ 1, which carry none). Legacy pixels take the conservative
 * `u_aoFallbackStrength` path. The tag also keeps C-05 alpha coverage intact:
 * `clamp(alpha, 0, 1)` is still 1 for every drawn opaque pixel; the S2 apply
 * restores alpha to 1 after decoding. Blended (`ALPHA_BLEND`) and
 * alpha-to-coverage draws keep their real alpha (overwriting it would change
 * blending / A2C coverage; keeping f_ind there needs Q-01-1
 * `blendFuncSeparate(srcRGB, dstRGB, ZERO, ONE)`).
 */
import type { ShaderChunk, ShaderFeature } from "../../contracts/program";
import { outputAlphaPreserving } from "../../output/outputAlphaPreservation";
import { makeShaderFeatureReplayGuard, stockChunkVerifier, stockFeatureVerifier } from "../../program/FeatureSelect";
import {
  registerStockCoreReplaySafeFeatureVerifier,
  registerStockSelectiveBloomFeatureVerifier,
  registerStockSignalChunkVerifier
} from "../../program/StockRegistries";

/** `fragment:pars` — luminance + fraction helper (declaration-level). */
export const indirectFractionParsChunk: ShaderChunk = {
  name: "a3d_prd03_indirectFractionPars",
  owner: "prd03",
  stage: "fragment",
  glsl: `// f_ind = luminance(indirect) / max(luminance(radiance), 1e-4)  (§6.3)
vec4 a3dWriteIndirectFraction(vec4 color, vec3 indirectRadiance) {
  float indLuma = dot(indirectRadiance, vec3(0.2126, 0.7152, 0.0722));
  float radLuma = max(dot(color.rgb, vec3(0.2126, 0.7152, 0.0722)), 1e-4);
  color.a = clamp(indLuma / radLuma, 0.0, 1.0);
  return color;
}
`,
  wgsl: `fn a3dWriteIndirectFraction(colorIn: vec4<f32>, indirectRadiance: vec3<f32>) -> vec4<f32> {
  var color = colorIn;
  let indLuma = dot(indirectRadiance, vec3<f32>(0.2126, 0.7152, 0.0722));
  let radLuma = max(dot(color.rgb, vec3<f32>(0.2126, 0.7152, 0.0722)), 1e-4);
  color.a = clamp(indLuma / radLuma, 0.0, 1.0);
  return color;
}
`
};

/**
 * `fragment:end` — the alpha write itself, in the C-02 generator's
 * forward-fragment scope (`program/ProgramGenerator.ts`
 * `forwardFragmentSource`): at `fragment:end` the final linear colour is
 * `a3dColor` (vec3), the alpha is `a3dAlpha`, and the indirect accumulators
 * `indirectDiffuse`/`indirectSpecular` are always declared (zero on unlit
 * programs). The generator then writes `outColor = vec4(a3dColor, a3dAlpha)`,
 * so the fraction goes into `a3dAlpha`. Blended draws keep their real alpha:
 * overwriting it would change blending (keeping f_ind there needs Q-01-1).
 *
 * The previous body wrote `o_color` and read `a3dIndirectRadiance`, which the
 * generator never declares, so every forward program under `A3D_QR_POST`
 * failed to compile ("'o_color' : undeclared identifier", #1139).
 */
export const indirectFractionWriteChunk: ShaderChunk = {
  name: "a3d_prd03_indirectFractionWrite",
  owner: "prd03",
  stage: "fragment",
  requires: ["a3d_prd03_indirectFractionPars"],
  glsl: `#if !defined(ALPHA_BLEND) && !defined(ALPHA_TO_COVERAGE)
a3dAlpha = 2.0 + a3dWriteIndirectFraction(vec4(a3dColor, a3dAlpha), indirectDiffuse + indirectSpecular).a;
#endif`,
  wgsl: `a3dAlpha = 2.0 + a3dWriteIndirectFraction(vec4<f32>(a3dColor, a3dAlpha), indirectDiffuse + indirectSpecular).a;`
};

/**
 * Offset added to f_ind in `color0.a` (see the module doc). The S2 apply
 * treats `alpha ≥ AO_INDIRECT_FRACTION_TAG − 0.5` as tagged and decodes
 * `w = clamp(alpha − AO_INDIRECT_FRACTION_TAG, 0, 1)`.
 */
export const AO_INDIRECT_FRACTION_TAG = 2;

export const INDIRECT_FRACTION_BIT = "indirectFraction";

export const indirectFractionFeature: ShaderFeature = trackStockFeature({
  id: "prd03.indirectFraction",
  owner: "prd03",
  // The registry filters entries by `flags.on(flag)`, so the entry flag is the
  // lane flag; `A3D_QR_POST_AO` applies §15 sub-flag semantics in `select`:
  // default-on under `A3D_QR_POST`, explicit `A3D_QR_POST_AO=0` opts out.
  flag: "A3D_QR_POST",
  chunks: ["a3d_prd03_indirectFractionPars", "a3d_prd03_indirectFractionWrite"],
  hooks: ["fragment:pars", "fragment:end"],
  select(input) {
    // Only forward HDR draws write f_ind; depth/distance/velocity variants
    // never produce a color0.a worth reading.
    if (input.pass !== "forward") return undefined;
    const explicit = input.flags.values.A3D_QR_POST_AO;
    if (explicit !== undefined && !input.flags.on("A3D_QR_POST_AO")) return undefined;
    // Alpha-preserving output: colour alpha is opacity, never a tag (output/outputAlphaPreservation.ts).
    if (outputAlphaPreserving(input.frameContext?.device)) return undefined;
    return INDIRECT_FRACTION_BIT;
  },
  defines() {
    return { A3D_INDIRECT_FRACTION: true };
  }
});

export function registerIndirectFractionShader(
  registerChunk: (c: ShaderChunk) => void,
  registerFeature: (f: ShaderFeature) => () => void
): () => void {
  registerChunk(indirectFractionParsChunk);
  registerChunk(indirectFractionWriteChunk);
  return registerFeature(indirectFractionFeature);
}

registerStockSignalChunkVerifier(stockChunkVerifier([indirectFractionParsChunk, indirectFractionWriteChunk]));
registerStockSelectiveBloomFeatureVerifier(stockFeatureVerifier([indirectFractionFeature]));
registerStockCoreReplaySafeFeatureVerifier(makeShaderFeatureReplayGuard([indirectFractionFeature]));
