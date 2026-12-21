/**
 * PRD-05 — lane-owned DIAGNOSTIC_ONLY rows + C-36 option coverage.
 *
 * This module holds the lane's remaining unwired C-17 additions and registers
 * one probe-value coverage row per field (§7.3). Entries clear as the fields
 * get wired — the `createAuraApp.assets.*` rows on Q-15-1. 5.0 (S5-WP19-04):
 * `model.lod` (MSFT_lod policy, `actor.renderItem.lodLevel` probe) and
 * `model.collider` (bounds collider, `actor.physicsBodies` probe) are wired
 * and no longer diagnostic-only. `createAuraApp.assets.maxTextureSize` is consumed: it caps GLB textures
 * (`typedGLBActorDecoderOptions` → `TypedGLBActorOptions.maxTextureSize`), primitive texture plans
 * (`compiler/renderer.ts` `nativeTextureSizeLimit`) and the decoder registry (`createAppAssetDecoders`).
 * `createAuraApp.assets.variant` is wired: it selects the model file
 * `createTypedGLBActor` fetches (`production-runtime/actor/assetVariant.ts`, observation
 * `actor.assetVariant.url`) and is reported per asset in `app.diagnostics().assets[i].variant`.
 */
import { DIAGNOSTIC_ONLY_FIELDS, registerOptionCoverage, type OptionCoverageRow } from "../../contracts/compiler";

export const PRD05_DIAGNOSTIC_ONLY: Readonly<Record<string, { readonly reason: string; readonly ownerPrd: number }>> = {
};

Object.assign(DIAGNOSTIC_ONLY_FIELDS, PRD05_DIAGNOSTIC_ONLY);

const row = (builder: string, field: string, probeValueA: unknown, probeValueB: unknown, observation?: string): OptionCoverageRow => ({
  builder,
  field,
  probeValueA,
  probeValueB,
  ownerPrd: 5,
  ...(observation ? { disposition: "runtime" as const, observation } : {})
});

registerOptionCoverage([
  row("model", "lod", "auto", { bias: 1.5, crossFadeSeconds: 0.2 }),
  row("model", "collider", "auto", false),
  row("createAuraApp.assets", "variant", "optimized", "mobile", "actor.assetVariant.url"),
  row("createAuraApp.assets", "maxTextureSize", 1024, 512)
]);
