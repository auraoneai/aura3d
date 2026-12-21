/**
 * S5 TAA resolve kernel variants, selected per post tier
 * (`PostTierResolution.taa.variant`, carried as `pipeline.taa.variant`).
 *
 * - `"full"` (High, Ultra): 3x3 weighted colour moments, motion-adaptive
 *   variance gamma (0.5 under fast motion up to `varianceGamma` when static)
 *   and a 16-tap Catmull-Rom history fetch.
 * - `"medium"` (Low, Medium): 5-tap plus-shaped colour moments whose variance
 *   box is intersected with the same taps' min/max box, a fixed gamma
 *   (`varianceGamma`, no motion widening) and a 4-tap bilinear history fetch.
 *   Velocity reprojection, the 3x3 previous-depth disocclusion test,
 *   reactive/coverage rejection and the feedback curve are unchanged, so
 *   moving and disoccluded pixels reject history exactly as the full kernel does.
 *
 * Each medium source is derived from its full source by checked text edits,
 * so the shared parts can never drift and the full sources stay byte-identical.
 */
export type TaaResolveVariant = "medium" | "full";

/** Replace one exact, unique occurrence; throws when the anchor is missing or repeated. */
export function replaceTaaShaderOnce(source: string, from: string, to: string): string {
  const index = source.indexOf(from);
  if (index < 0 || source.indexOf(from, index + from.length) >= 0) {
    throw new Error(`TAA variant anchor must occur exactly once: ${from.slice(0, 60)}`);
  }
  return source.slice(0, index) + to + source.slice(index + from.length);
}

/** Replace the text from `start` (inclusive) up to `end` (exclusive); both anchors must exist once. */
export function replaceTaaShaderBlock(source: string, start: string, end: string, to: string): string {
  const startIndex = source.indexOf(start);
  const endIndex = startIndex < 0 ? -1 : source.indexOf(end, startIndex + start.length);
  if (startIndex < 0 || endIndex < 0 || source.indexOf(start, startIndex + 1) >= 0) {
    throw new Error(`TAA variant block anchors not found once: ${start.slice(0, 60)}`);
  }
  return source.slice(0, startIndex) + to + source.slice(endIndex);
}
