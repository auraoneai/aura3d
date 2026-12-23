// PRD-07 P4/P5 — lane-07 *pars* library for the T0-05(b) per-item
// ShaderFeature.select evaluation. The registered features in lanes/prd07.ts
// delegate here so a program-acquire path (ProgramGenerator per-item
// evaluation, or MaterialFeatures bit population) resolves identical values.
//
// Call snippet for the prd01 T0-05 consumer (see qr issue #490):
//
//   import { prd07FeatureBits } from ".../vfx/prd07FeaturePars";
//   // inside contributingFeatures(f, flags, input) — per RenderItem:
//   for (const [id, value] of Object.entries(prd07FeatureBits(input))) {
//     if (f.features[id] === undefined) out.push({ feature: byId(id), value });
//   }
//
// or, populating bits at MaterialFeatures build time when ctx.item is known:
//
//   Object.assign(features, prd07FeatureBits({ item, pass: f.pass, tier, flags }));

import type { ShaderFeatureSelectInput } from "../contracts/program";
import { MaterialInstance } from "../MaterialInstance";
import { prd07WetnessState } from "../atmosphere/shaders/wetness.glsl";
import type { Prd07FogVariant } from "../atmosphere/shaders/fog.wgsl";
import { prd07ForwardFog } from "../atmosphere/fogUniformStore";
import { hasPrd07ManagedFrameContext } from "./Prd07FrameState";

/** "prd07.fog": height fog model on analytic tiers, volumetric otherwise; `-noise` while the live fog has density noise. */
export function prd07FogSelect(input: Pick<ShaderFeatureSelectInput, "flags" | "tier"> & Partial<Pick<ShaderFeatureSelectInput, "item" | "frameContext">>): Prd07FogVariant | undefined {
  if (!input.flags.on("A3D_QR_VFX_FOG")) return undefined;
  // three.js `material.fog = false`: a material that opts out of scene fog draws with the fog-free program.
  if (prd07MaterialFogOptOut(input.item)) return undefined;
  const model = input.tier.volumetricFog === "analytic" ? "height" : "volumetric";
  return (prd07ForwardFog(input.frameContext)?.uniforms.fogNoise?.[1] ?? 0) > 0 ? `${model}-noise` : model;
}

/** True when the item's material sets `fog: false` (its base material, for a material instance). */
export function prd07MaterialFogOptOut(item: ShaderFeatureSelectInput["item"] | undefined): boolean {
  const material = item?.material;
  const base = material instanceof MaterialInstance ? material.baseMaterial : material;
  return (base as { readonly fog?: boolean } | undefined)?.fog === false;
}

/** Lit shader keys — mirrors the C-02 `lighting: "lit"` rule in
 *  `program/MaterialFeatures.ts` (`/pbr|skinned-lit/i`, lane 01). */
const LIT_SHADER_KEY = /pbr|skinned-lit/i;

/** "prd07.wetness" — only while a wetness driver is live (§6.8; IC-0: no
 *  chunk injected into a dry scene), and only for lit forward draws: the
 *  `fragment:material` call chunk edits `PhysicalMaterial material`, which
 *  unlit / depth / shadow programs do not have (wetness landmine, #880). */
export function prd07WetnessSelect(input?: Pick<ShaderFeatureSelectInput, "item" | "pass" | "frameContext">): true | undefined {
  const w = prd07WetnessState(input?.frameContext);
  if (!(w.wetness > 0 || w.rainRipples > 0 || w.snowCover > 0)) return undefined;
  if (input === undefined) return true;
  if (input.pass !== "forward") return undefined;
  const material = input.item.material;
  // Program identity belongs to the base; per-instance uniforms stay on the wrapper.
  const base = material instanceof MaterialInstance ? material.baseMaterial : material;
  const shaderKey = base?.shaderKey ?? "";
  return LIT_SHADER_KEY.test(shaderKey) ? true : undefined;
}

/** Evaluate every lane-07 feature bit for one item. Sparse — only active
 *  features appear; merge over `f.features` without overwriting set bits. */
export function prd07FeatureBits(input: ShaderFeatureSelectInput): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  const fog = input.frameContext !== undefined && hasPrd07ManagedFrameContext(input.frameContext) && prd07ForwardFog(input.frameContext) === null
    ? undefined : prd07FogSelect(input);
  if (fog !== undefined) out["prd07.fog"] = fog;
  const wet = prd07WetnessSelect(input);
  if (wet !== undefined) out["prd07.wetness"] = wet;
  return out;
}
