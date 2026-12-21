// PRD-02 Phase 2 — `effects.contactShadows` (§7 builder surface, C-10).
// `effect: "contact-shadows"` is an additive AuraEffectType member (CCR-02-2);
// the runtime node carries it verbatim via a cast until the union ships.

import type { AuraEffectNode, AuraEffectType } from "./types.js";
import { AuraNodeBuilder } from "./builder.js";

/**
 * `effects.contactShadows(options)`: a screen-space contact-shadow mask built from scene depth. Every visible
 * shadow-casting light gets its own mask channel: a directional light is marched along its direction, a spot or point
 * light toward its position (never past it). Forward lighting multiplies each channel into that light's contribution
 * only; ambient and environment light are never darkened. Works on WebGL2 and WebGPU, for every lit PBR receiver
 * including the glTF-extension texture variants. With no shadow-casting light, nothing renders and
 * `app.diagnostics().shadows.contactShadows.unavailable` is `"no-shadow-casting-light"`.
 */
export interface AuraContactShadowOptions {
  /** March length in metres (default 0.25). For a spot or point light it is also capped at the distance to the light. */
  readonly length?: number;
  /** Self-shadow bias in metres (default 0.05). */
  readonly thickness?: number;
  /** Steps of the directional march (default 12). Spot and point lights use min(steps, tier steps: low/medium 8, high 12, ultra 16). */
  readonly steps?: 8 | 12 | 16;
  /** Mask strength, 0..1 (default 1). */
  readonly intensity?: number;
  /**
   * Which lights are marched. `"shadowed"` (default): every shadow-casting directional, spot and point light.
   * `"sun"`: shadow-casting directional lights only.
   */
  readonly lights?: "sun" | "shadowed";
}

/** Extra fields ride on the effect node; consumed by the prd02 C-36 handler. */
export interface AuraContactShadowsNode extends AuraEffectNode {
  readonly contactShadows: Required<AuraContactShadowOptions>;
}

export const lightingEffectBuilders = {
  contactShadows: (options: AuraContactShadowOptions = {}) =>
    new AuraNodeBuilder<AuraEffectNode>({
      kind: "effect",
      effect: "contact-shadows" as AuraEffectType,
      contactShadows: {
        length: options.length ?? 0.25,
        thickness: options.thickness ?? 0.05,
        steps: options.steps ?? 12,
        intensity: options.intensity ?? 1,
        lights: options.lights ?? "shadowed"
      }
    } as AuraEffectNode)
} as const;
