// PRD-07 P1-T15 — lane-owned diagnostic-only field rows (§6.9).
// Every row this lane carried is now consumed and has left the table:
//   - `effect.flipbookAtlas` / `effect.frameStagger`: `effects.flipbook({ atlas, frameStagger })` →
//     `production-runtime/effects/FlipbookAtlasLayout.ts` → particle `u_atlasRect` / `u_frameRects` and the
//     per-sprite start frame in `CpuEmitter.flipbookFrame`.
//   - `atmosphere.volumetric.noise`: `effects.volumetricFog({ noise })` → the froxel inject `u_noise*` uniforms
//     (`vfx/contributors.ts` prd07.volumetric) and the analytic forward fog's fallback.
//   - `effects.trail.width`: `effects.trail({ width })` → `RibbonBatch.upsertTrail({ width })` (ribbon half-width).

export const PRD07_DIAGNOSTIC_ONLY_FIELDS: Readonly<Record<string, { readonly reason: string; readonly ownerPrd: number }>> = {};
