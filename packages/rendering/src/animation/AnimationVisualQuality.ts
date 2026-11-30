import { evaluateFrameVisualQuality, type FrameVisualMetrics, type FrameVisualQualityThresholds } from "../FrameVisualMetrics.js";

/**
 * One captured frame to judge with `createAnimationVisualQualityReport`: an `id` for the report, the
 * frame's measured metrics, how many characters are visible in it, and flags for the three things that
 * fail a frame outright (a caption over the action, visible page chrome, a visible debug overlay).
 */
export interface AnimationFrameVisualInput {
  readonly id: string;
  readonly metrics: FrameVisualMetrics;
  readonly characterCount?: number | undefined;
  readonly captionOccluded?: boolean | undefined;
  readonly routeChromeVisible?: boolean | undefined;
  readonly debugOverlayVisible?: boolean | undefined;
}

/**
 * The verdict for one frame in an animation visual quality report: its id, `ok`, and the reasons it
 * failed (empty when it passed).
 */
export interface AnimationFrameVisualQuality {
  readonly id: string;
  readonly ok: boolean;
  readonly failures: readonly string[];
}

/**
 * The result of `createAnimationVisualQualityReport`: a pass or fail per frame with the reasons, the largest number
 * of characters visible in any frame, and `blockers`, every failure prefixed with its frame id. `ok` is true when
 * there are no blockers.
 */
export interface AnimationVisualQualityReport {
  readonly kind: "animation-visual-quality";
  readonly ok: boolean;
  readonly frames: readonly AnimationFrameVisualQuality[];
  readonly visibleCharacterCount: number;
  readonly blockers: readonly string[];
}

/**
 * Options of `createAnimationVisualQualityReport`: metric thresholds that replace the defaults, and the
 * least number of characters that must be visible in the best frame (default 2).
 */
export interface AnimationVisualQualityOptions {
  readonly thresholds?: FrameVisualQualityThresholds | undefined;
  readonly minVisibleCharacters?: number | undefined;
}

/**
 * Judges frame metrics you measured from captured frames of an animation. A frame fails when a metric is outside the
 * thresholds (for example too dark, too flat or too few colours), when a caption covers the action, or when page
 * chrome or a debug overlay is visible. The report is also blocked when fewer than `minVisibleCharacters` (default 2)
 * characters are visible in the best frame. It reads the numbers you pass and does not look at pixels.
 *
 * @example
 * import { createAnimationVisualQualityReport } from "@aura3d/engine/devtools";
 *
 * const metrics = {
 *   width: 1280, height: 720, pixelCount: 921600, nonDarkPixels: 599040, nonDarkRatio: 0.65, salientPixels: 202752, salientRatio: 0.22,
 *   occupiedAreaRatio: 0.6, occupiedQuadrants: 4, meanLuma: 96, averageLuma: 96, minLuma: 2, maxLuma: 250, darkPixelRatio: 0.35,
 *   colorBuckets: 40, dominantBucketRatio: 0.3, edgePixels: 46080, edgePixelRatio: 0.05, flatPixels: 304128, flatPixelRatio: 0.33,
 *   localContrastPixels: 59904, localContrastRatio: 0.065
 * };
 * const report = createAnimationVisualQualityReport([
 *   { id: "shot-1-frame-0", metrics, characterCount: 2 },
 *   { id: "shot-2-frame-0", metrics: { ...metrics, nonDarkRatio: 0.01 }, characterCount: 1, debugOverlayVisible: true }
 * ]);
 * console.log(report.ok, report.blockers);
 * // false ["shot-2-frame-0: nonDarkRatio 0.01 < 0.08", "shot-2-frame-0: debug overlay is visible"]
 */
export function createAnimationVisualQualityReport(
  frames: readonly AnimationFrameVisualInput[],
  options: AnimationVisualQualityOptions = {}
): AnimationVisualQualityReport {
  const thresholds = options.thresholds ?? defaultAnimationVisualQualityThresholds;
  const frameResults = frames.map((frame): AnimationFrameVisualQuality => {
    const base = evaluateFrameVisualQuality(frame.metrics, thresholds);
    const failures = [
      ...base.failures,
      frame.captionOccluded ? "caption occludes important action" : undefined,
      frame.routeChromeVisible ? "route chrome is visible" : undefined,
      frame.debugOverlayVisible ? "debug overlay is visible" : undefined
    ].filter((failure): failure is string => Boolean(failure));
    return { id: frame.id, ok: failures.length === 0, failures };
  });
  const visibleCharacterCount = Math.max(0, ...frames.map((frame) => frame.characterCount ?? 0));
  const blockers = [
    ...frameResults.flatMap((frame) => frame.failures.map((failure) => `${frame.id}: ${failure}`)),
    visibleCharacterCount < (options.minVisibleCharacters ?? 2)
      ? `visibleCharacterCount ${visibleCharacterCount} < ${options.minVisibleCharacters ?? 2}`
      : undefined
  ].filter((blocker): blocker is string => Boolean(blocker));
  return {
    kind: "animation-visual-quality",
    ok: blockers.length === 0,
    frames: frameResults,
    visibleCharacterCount,
    blockers
  };
}

export const defaultAnimationVisualQualityThresholds: FrameVisualQualityThresholds = {
  minNonDarkRatio: 0.08,
  minSalientRatio: 0.035,
  minOccupiedAreaRatio: 0.08,
  minOccupiedQuadrants: 2,
  minColorBuckets: 6,
  maxDominantBucketRatio: 0.92,
  maxFlatPixelRatio: 0.98,
  minLocalContrastRatio: 0.002
};
