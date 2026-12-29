/**
 * Screen-feel strengths for Iron Crown's combat events (5.8.0 re-tune).
 *
 * Since 5.8.0 the engine's screen-feel pass (flash, chroma, radial blur, vignette from the feel bus) also draws on
 * WebGPU, the default back end here. The pass adds `flash` to the linear HDR colour before tone mapping, which on this
 * dark arena reads several times stronger than the DOM overlay it replaced: on a real-GPU burst capture a light hit
 * lifted the mean frame luma from ~33 to ~55 and a heavy hit to ~87, a grey veil over both fighters on most hits.
 *
 * These rows keep the `fighting` preset's camera, hit-stop and haptics values and cut only the flash, so a hit still
 * pops without washing the fighters out. Flash safety (WCAG 2.3.1) then took the flash of repeated hits to almost nothing
 * and cut the colour split and the K.O. vignette: both move every bright edge of the frame at once.
 */
import type { AuraFeelEventSpec } from "@aura3d/engine";

export const IRON_CROWN_FEEL: Readonly<Record<string, AuraFeelEventSpec>> = {
  "hit-light": { shake: 0.25, punch: { fov: -1.5, dolly: 0.1 }, hitStop: { seconds: 0.045, scope: "actors" }, haptics: { strong: 0.3, weak: 0.2, ms: 40 }, screen: { flash: 0 } },
  "hit-heavy": { shake: 0.55, punch: { fov: -4, dolly: 0.35 }, hitStop: { seconds: 0.07, scope: "actors" }, haptics: { strong: 0.8, weak: 0.4, ms: 90 }, screen: { flash: 0.01, chroma: 0.15, radialBlur: 0.2 } },
  "ko": { shake: 0.8, punch: { fov: -6, dolly: 0.5 }, hitStop: { seconds: 0.1 }, haptics: { strong: 1, weak: 0.6, ms: 180 }, screen: { flash: 0.03, vignette: 0.3 } }
};

/** Applies the rows over the `fighting` preset (call after `app.feel.preset("fighting")`). */
export function applyIronCrownFeel(feel: { define(event: string, spec: AuraFeelEventSpec): void } | undefined): void {
  if (!feel) return;
  for (const [event, spec] of Object.entries(IRON_CROWN_FEEL)) feel.define(event, spec);
}
