import type { CollectedLocalShadow } from "../LightCollector";

export const MAX_SHADOW_SOFTNESS_TEXELS = 8;
export type ShadowFilterQuality = "economy" | "balanced" | "quality";

/** Two low bits retain the existing bias flags. Zero filter code preserves
 * the default bilinear comparison, one selects a single texel. Other codes
 * carry a radius in 1/256 texels and a grid size, exactly representable in f32. */
export function localShadowFilter(options?: CollectedLocalShadow) {
  if (options?.variance) return { code: 0, filter: "vsm", taps: 4 };
  const fallback = options?.filter === "pcss" ? { fallback: "local-pcss-to-pcf" } : {};
  if (options?.filter === "hard" || options?.softness === 0) return { code: 1, filter: "hard", taps: 1, radius: 0 };
  if (options?.filter === undefined && options?.softness === undefined && !options?.filterQuality) {
    return { code: 0, filter: "pcf", taps: 4, radius: 0.5 };
  }
  const units = Math.max(1, Math.round(Math.min(options?.softness ?? 1, MAX_SHADOW_SOFTNESS_TEXELS) * 256));
  const wide = options?.filterQuality ? options.filterQuality === "quality" : units > 256;
  return { code: units * 2 + Number(wide), filter: "pcf", taps: wide ? 25 : 9, radius: units / 256, ...fallback };
}

/** Receiver work per lookup (before cascade blending), with early-out
 * searches counted at their maximum cost. */
export function sunShadowFilter(config: Pick<import("./ShadowSystem").ShadowSystemConfigInput,
    "filter" | "filterQuality" | "softness" | "pcfTapTier" | "contactHardening">) {
  if (config.filter === "vsm") return { filter: "vsm", taps: 1 };
  if (config.filter === "hard" || config.softness === 0) return { filter: "hard", radius: 0, taps: 1 };
  const radius = Math.min(config.softness ?? 1, MAX_SHADOW_SOFTNESS_TEXELS);
  const gridTaps = config.filterQuality === "quality" ? 25 : config.filterQuality ? 9
    : radius <= 1 ? 9 : radius <= 2 ? 25 : 32;
  const taps = Math.min(gridTaps, config.pcfTapTier ?? 32);
  const pcss = config.contactHardening;
  if (!pcss) return { filter: "pcf", radius, taps };
  const tier = config.filterQuality ?? (pcss.balanced ? "balanced" : pcss.economy ? "economy" : "quality");
  const maxRadius = pcss.maxRadiusTexels ?? 32;
  return {
    filter: "pcss", radius: Math.min(maxRadius, Math.max(0.5, pcss.minRadiusTexels ?? 1)), maxRadius,
    lightSize: pcss.lightSize, taps: tier === "balanced" ? 20 : tier === "economy" ? 24 : 48, blockerTaps: tier === "quality" ? 16 : 8,
    fallbackTaps: taps, fallbackReceivers: ["classic", "custom", "shadow-catcher"]
  };
}
