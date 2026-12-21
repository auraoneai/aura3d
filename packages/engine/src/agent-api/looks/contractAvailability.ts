// PRD-13 — contract-slot availability for the prompt-plan compiler.
// `nodes/` may not value-import `@aura3d/rendering` (PRD-15 §6.3 layering
// gate), so the slot probes `compilePromptPlanV2` needs live here in the
// looks tier, next to `lookDiagnostics.ts`, which reads the same slots.
//
// A plan compiles before any app exists. With the lean root entry
// (`@aura3d/engine`) the lanes that provide these contracts are not loaded yet
// at that point: `createAuraApp` loads the prd07 effects lane for any scene
// with an effect node (`lanes/optionalLoader.ts` `ensureOptionalLanesForScene`,
// headless apps included) and the prd03 post lane with every full boot
// (`lanes/core.ts`). Gating the plan on "slot provided right now" therefore
// dropped the cinematic plan's rain and wet reflection whenever the plan was
// compiled before the first mount. Availability is the flag plus "the slot is
// provided or its lane loads on demand"; the runtime still reports an effect
// that produced no pixels (`lookDiagnostics.ts`, `diagnostics().effects`).

import type { QrFlags } from "@aura3d/rendering/contracts";
import { particleRenderHookSlot, skyBackgroundSlot } from "@aura3d/rendering/contracts";
import { appExtensionsAll } from "../../contracts/app.js";

/**
 * Lanes this engine build loads on demand at app boot. Every published entry
 * ships `lanes/optionalLoader.ts` (prd07) and `lanes/core.ts` (prd03); an
 * embedder that strips them sets `globalThis.__A3D_LAZY_LANES__ = false` so
 * plans fall back to the loaded-slot check.
 */
function lazyLanesShipped(): boolean {
  return (globalThis as { __A3D_LAZY_LANES__?: unknown }).__A3D_LAZY_LANES__ !== false;
}

/**
 * C-20 emitters are pixel-backed when `A3D_QR_VFX` is on and the particle slot
 * is real, or will be once the prd07 lane loads for the scene's effect node.
 */
export function pixelBackedEffectsAvailable(flags: QrFlags): boolean {
  return flags.on("A3D_QR_VFX") && (particleRenderHookSlot.provided || lazyLanesShipped());
}

/** Whether a prompt-plan mapping's required contract has a real provider (now, or from a lane the boot loads). */
export function promptContractAvailable(contract: string, flags: QrFlags): boolean {
  if (contract === "C-21") return flags.on("A3D_QR_VFX") && (skyBackgroundSlot.provided || lazyLanesShipped());
  if (contract === "C-13") {
    return flags.on("A3D_QR_POST") && (appExtensionsAll().some((entry) => entry.member === "post" && entry.owner !== "prd15") || lazyLanesShipped());
  }
  return false;
}
