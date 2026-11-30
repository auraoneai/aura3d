import {
  createPromptAnimationIssue,
  promptAnimationContractVersion,
  type PromptAnimationFrameRate,
  type PromptAnimationId,
  type PromptAnimationSeconds,
  type PromptAnimationValidationIssue
} from "./PromptAnimationContract.js";

export const animationMotionQualitySchemaVersion = "aura3d-animation-motion-quality/v1" as const;

export type AnimationMotionQualityStatus = "pass" | "fail";
export type AnimationMotionRegionKind = "head" | "torso" | "arm" | "hand" | "leg" | "mouth" | "prop" | "background";
export type AnimationMotionSegmentKind = "establishing" | "dialogue" | "action" | "camera" | "transition";

export interface AnimationMotionFrameRegionSample {
  readonly id: PromptAnimationId;
  readonly kind: AnimationMotionRegionKind;
  readonly characterId?: PromptAnimationId | undefined;
  readonly visible: boolean;
  readonly delta: number;
  readonly mouthDelta?: number | undefined;
}

export interface AnimationMotionFrameSample {
  readonly frame: number;
  readonly time: PromptAnimationSeconds;
  readonly frameHash: string;
  readonly globalDelta: number;
  readonly cameraMoveExpected?: boolean | undefined;
  readonly regions: readonly AnimationMotionFrameRegionSample[];
}

export interface AnimationMotionSegmentInput {
  readonly id: PromptAnimationId;
  readonly shotId?: PromptAnimationId | undefined;
  readonly kind: AnimationMotionSegmentKind;
  readonly startFrame: number;
  readonly endFrame: number;
  readonly characterIds?: readonly PromptAnimationId[] | undefined;
  readonly cameraMoveExpected?: boolean | undefined;
}

export interface AnimationMotionQualityThresholds {
  readonly minFrameHashChanges: number;
  readonly minGlobalDelta: number;
  readonly minRegionDelta: number;
  readonly minMouthDelta: number;
  readonly minIndependentRegionKinds: number;
  readonly maxGlobalOnlyFrameRatio: number;
}

/**
 * The motion analysis of one segment of an episode: how many sampled frames it has, how often the frame hash changed,
 * which region kinds and characters moved, and whether the motion is only whole-frame motion.
 */
export interface AnimationMotionSegmentReport {
  readonly id: PromptAnimationId;
  readonly shotId?: PromptAnimationId | undefined;
  readonly kind: AnimationMotionSegmentKind;
  readonly startFrame: number;
  readonly endFrame: number;
  /** Sampled frames whose frame number lies in `startFrame..endFrame`, both inclusive. */
  readonly frameCount: number;
  /** How many times `frameHash` differs between consecutive sampled frames of the segment. */
  readonly frameHashChanges: number;
  readonly averageGlobalDelta: number;
  readonly averageLocalRegionDelta: number;
  /** Kinds of visible regions whose `delta` reached `minRegionDelta` in some frame, sorted. */
  readonly movingRegionKinds: readonly AnimationMotionRegionKind[];
  readonly movingCharacterIds: readonly PromptAnimationId[];
  /** Characters with a visible mouth region whose `mouthDelta` (or `delta`) reached `minMouthDelta`. */
  readonly mouthMotionCharacterIds: readonly PromptAnimationId[];
  /**
   * Share of the segment's frames (0 to 1) where the whole frame changed but no visible region did. 1 when the
   * segment has no frames.
   */
  readonly globalOnlyFrameRatio: number;
  readonly cameraMoveExpected: boolean;
  /** True when the segment raised no error issue. */
  readonly pass: boolean;
  readonly issues: readonly PromptAnimationValidationIssue[];
}

/**
 * The result of `createAnimationMotionQualityReport`: whether the sampled frames of an episode show independent
 * character or object motion and not a still image that is only panned or zoomed.
 */
export interface AnimationMotionQualityReport {
  readonly artifact: "animation-motion-quality";
  readonly schemaVersion: typeof animationMotionQualitySchemaVersion;
  readonly contractId: string;
  readonly episodeId: PromptAnimationId;
  readonly generatedAt?: string | undefined;
  readonly frameRate: PromptAnimationFrameRate;
  readonly frameCount: number;
  readonly status: AnimationMotionQualityStatus;
  /** The thresholds used, after merging the input overrides into the defaults. */
  readonly thresholds: AnimationMotionQualityThresholds;
  readonly frameHashChanges: number;
  /** True when every segment exceeds `maxGlobalOnlyFrameRatio`, which fails the report. */
  readonly globalOnlyMotion: boolean;
  readonly segments: readonly AnimationMotionSegmentReport[];
  readonly issues: readonly PromptAnimationValidationIssue[];
}

/**
 * Input of `createAnimationMotionQualityReport`: frame samples you measured from rendered frames, and the timeline
 * segments to judge them by.
 */
export interface CreateAnimationMotionQualityReportInput {
  readonly episodeId: PromptAnimationId;
  readonly frameRate: PromptAnimationFrameRate;
  /**
   * One sample per captured frame, in any order. `globalDelta` and the region `delta` values are change amounts you
   * measured against the previous frame; they are compared with the thresholds as given.
   */
  readonly frames: readonly AnimationMotionFrameSample[];
  /**
   * Frame ranges to judge. A `"dialogue"` segment needs mouth motion; `"dialogue"` and `"action"` segments need at
   * least two moving region kinds.
   */
  readonly segments: readonly AnimationMotionSegmentInput[];
  readonly generatedAt?: string | undefined;
  /**
   * Overrides for single thresholds. Defaults: 2 frame-hash changes, global delta 0.01, region delta 0.025, mouth
   * delta 0.015, 2 independent region kinds, global-only frame ratio at most 0.6.
   */
  readonly thresholds?: Partial<AnimationMotionQualityThresholds> | undefined;
}

export const defaultAnimationMotionQualityThresholds: AnimationMotionQualityThresholds = {
  minFrameHashChanges: 2,
  minGlobalDelta: 0.01,
  minRegionDelta: 0.025,
  minMouthDelta: 0.015,
  minIndependentRegionKinds: 2,
  maxGlobalOnlyFrameRatio: 0.6
};

/**
 * Judges frame samples of a rendered episode for real motion. It fails when there are no frames or segments, when too
 * few frame hashes change, when a dialogue segment has no mouth motion, when an action or dialogue segment has fewer
 * than two kinds of moving regions, or when the motion is only whole-frame motion. It reads the numbers you pass and
 * does not look at pixels. Pure and synchronous.
 *
 * @example
 * import { createAnimationMotionQualityReport } from "@aura3d/engine/devtools";
 *
 * const region = (kind: "arm" | "mouth", delta: number) => ({ id: `pip-${kind}`, kind, characterId: "pip", visible: true, delta });
 * const sample = (frame: number, frameHash: string, arm: number, mouth: number) =>
 *   ({ frame, time: frame / 30, frameHash, globalDelta: 0.02, regions: [region("arm", arm), region("mouth", mouth)] });
 * const report = createAnimationMotionQualityReport({
 *   episodeId: "moon-garden-01", frameRate: 30,
 *   frames: [sample(0, "a1", 0.08, 0.04), sample(1, "b2", 0.06, 0.03), sample(2, "c3", 0.07, 0.05)],
 *   segments: [{ id: "shot-1-dialogue", kind: "dialogue", startFrame: 0, endFrame: 2 }]
 * });
 * console.log(report.status, report.segments[0]?.movingRegionKinds); // "pass" ["arm", "mouth"]
 */
export function createAnimationMotionQualityReport(
  input: CreateAnimationMotionQualityReportInput
): AnimationMotionQualityReport {
  const thresholds = { ...defaultAnimationMotionQualityThresholds, ...input.thresholds };
  const sortedFrames = [...input.frames].sort((a, b) => a.frame - b.frame);
  const frameHashChanges = countFrameHashChanges(sortedFrames);
  const segments = input.segments.map((segment) => analyzeAnimationMotionSegment(segment, sortedFrames, thresholds));
  const issues: PromptAnimationValidationIssue[] = [];

  if (sortedFrames.length === 0) {
    issues.push(createPromptAnimationIssue("error", "animation-motion-frames-missing", "Motion quality requires sampled frames."));
  }
  if (frameHashChanges < thresholds.minFrameHashChanges) {
    issues.push(
      createPromptAnimationIssue(
        "error",
        "animation-motion-frame-hashes-static",
        `Motion quality requires at least ${thresholds.minFrameHashChanges} frame hash changes.`
      )
    );
  }
  if (segments.length === 0) {
    issues.push(
      createPromptAnimationIssue("error", "animation-motion-segments-missing", "Motion quality requires timeline segments.")
    );
  }
  issues.push(...segments.flatMap((segment) => segment.issues));

  const globalOnlyMotion =
    segments.length > 0 && segments.every((segment) => segment.globalOnlyFrameRatio > thresholds.maxGlobalOnlyFrameRatio);
  if (globalOnlyMotion) {
    issues.push(
      createPromptAnimationIssue(
        "error",
        "animation-motion-global-only",
        "Motion appears to be global-only still-image motion instead of independent character or object animation."
      )
    );
  }

  return {
    artifact: "animation-motion-quality",
    schemaVersion: animationMotionQualitySchemaVersion,
    contractId: promptAnimationContractVersion,
    episodeId: input.episodeId,
    generatedAt: input.generatedAt,
    frameRate: input.frameRate,
    frameCount: sortedFrames.length,
    status: issues.some((issue) => issue.severity === "error") ? "fail" : "pass",
    thresholds,
    frameHashChanges,
    globalOnlyMotion,
    segments,
    issues
  };
}

export function validateAnimationMotionQuality(
  report: AnimationMotionQualityReport
): readonly PromptAnimationValidationIssue[] {
  const issues: PromptAnimationValidationIssue[] = [];
  if (report.schemaVersion !== animationMotionQualitySchemaVersion) {
    issues.push(
      createPromptAnimationIssue(
        "error",
        "animation-motion-schema-version-unknown",
        `Unknown animation motion quality schema "${report.schemaVersion}".`
      )
    );
  }
  if (report.status !== "pass") {
    issues.push(
      createPromptAnimationIssue("error", "animation-motion-status-fail", "Animation motion quality report did not pass.")
    );
  }
  if (report.globalOnlyMotion) {
    issues.push(
      createPromptAnimationIssue(
        "error",
        "animation-motion-global-only",
        "Animation motion quality report detected global-only still-image motion."
      )
    );
  }
  return [...issues, ...report.issues];
}

function analyzeAnimationMotionSegment(
  segment: AnimationMotionSegmentInput,
  frames: readonly AnimationMotionFrameSample[],
  thresholds: AnimationMotionQualityThresholds
): AnimationMotionSegmentReport {
  const segmentFrames = frames.filter((frame) => frame.frame >= segment.startFrame && frame.frame <= segment.endFrame);
  const issues: PromptAnimationValidationIssue[] = [];
  const allRegions = segmentFrames.flatMap((frame) => frame.regions.filter((region) => region.visible));
  const movingRegions = allRegions.filter((region) => region.delta >= thresholds.minRegionDelta);
  const movingRegionKinds = uniqueSorted(movingRegions.map((region) => region.kind));
  const movingCharacterIds = uniqueSorted(movingRegions.flatMap((region) => (region.characterId ? [region.characterId] : [])));
  const mouthMotionCharacterIds = uniqueSorted(
    allRegions.flatMap((region) =>
      region.kind === "mouth" && (region.mouthDelta ?? region.delta) >= thresholds.minMouthDelta && region.characterId
        ? [region.characterId]
        : []
    )
  );
  const globalOnlyFrames = segmentFrames.filter((frame) => {
    const maxLocalDelta = Math.max(0, ...frame.regions.filter((region) => region.visible).map((region) => region.delta));
    return frame.globalDelta >= thresholds.minGlobalDelta && maxLocalDelta < thresholds.minRegionDelta;
  });
  const frameHashChanges = countFrameHashChanges(segmentFrames);
  const averageGlobalDelta = average(segmentFrames.map((frame) => frame.globalDelta));
  const averageLocalRegionDelta = average(allRegions.map((region) => region.delta));
  const globalOnlyFrameRatio = segmentFrames.length === 0 ? 1 : globalOnlyFrames.length / segmentFrames.length;
  const cameraMoveExpected = Boolean(segment.cameraMoveExpected ?? segmentFrames.some((frame) => frame.cameraMoveExpected));

  if (segmentFrames.length === 0) {
    issues.push(
      createPromptAnimationIssue("error", "animation-motion-segment-frames-missing", `Motion segment "${segment.id}" has no sampled frames.`, {
        path: `segments.${segment.id}`
      })
    );
  }
  if ((segment.kind === "action" || segment.kind === "dialogue") && movingRegionKinds.length < thresholds.minIndependentRegionKinds) {
    issues.push(
      createPromptAnimationIssue(
        "error",
        "animation-motion-independent-regions-missing",
        `Motion segment "${segment.id}" requires at least ${thresholds.minIndependentRegionKinds} independently moving region kinds.`,
        { path: `segments.${segment.id}` }
      )
    );
  }
  if (segment.kind === "dialogue" && mouthMotionCharacterIds.length === 0) {
    issues.push(
      createPromptAnimationIssue(
        "error",
        "animation-motion-mouth-missing",
        `Dialogue segment "${segment.id}" requires mouth-region motion.`,
        { path: `segments.${segment.id}` }
      )
    );
  }
  if (globalOnlyFrameRatio > thresholds.maxGlobalOnlyFrameRatio && !cameraMoveExpected && segment.kind !== "transition") {
    issues.push(
      createPromptAnimationIssue(
        "error",
        "animation-motion-segment-global-only",
        `Motion segment "${segment.id}" looks like global-only still-image movement.`,
        { path: `segments.${segment.id}` }
      )
    );
  }

  return {
    id: segment.id,
    shotId: segment.shotId,
    kind: segment.kind,
    startFrame: segment.startFrame,
    endFrame: segment.endFrame,
    frameCount: segmentFrames.length,
    frameHashChanges,
    averageGlobalDelta,
    averageLocalRegionDelta,
    movingRegionKinds,
    movingCharacterIds,
    mouthMotionCharacterIds,
    globalOnlyFrameRatio,
    cameraMoveExpected,
    pass: issues.every((issue) => issue.severity !== "error"),
    issues
  };
}

function countFrameHashChanges(frames: readonly AnimationMotionFrameSample[]): number {
  let changes = 0;
  for (let index = 1; index < frames.length; index += 1) {
    if (frames[index]?.frameHash !== frames[index - 1]?.frameHash) changes += 1;
  }
  return changes;
}

function average(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(6));
}

function uniqueSorted<T extends string>(values: readonly T[]): readonly T[] {
  return Array.from(new Set(values)).sort();
}
