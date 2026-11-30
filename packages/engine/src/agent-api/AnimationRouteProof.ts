import {
  createPromptAnimationIssue,
  promptAnimationContractVersion,
  type PromptAnimationFrameRate,
  type PromptAnimationId,
  type PromptAnimationSeconds,
  type PromptAnimationValidationIssue
} from "./PromptAnimationContract.js";
import { assets } from "./AssetDecoders.js";

/**
 * Schema version written to every animation route proof, `"aura3d-animation-route-proof/v1"`.
 * `validateAnimationRouteProof` reports a proof with any other version.
 */
export const animationRouteProofSchemaVersion = "aura3d-animation-route-proof/v1" as const;

/** Verdict of a route proof: `"pass"` when it has no error issue, otherwise `"fail"`. */
export type AnimationRouteProofStatus = "pass" | "fail";

/**
 * One asset the animation route loaded. A character or set asset counts toward the proof only when `typedAsset` and
 * `ready` are true and `source` is `"aura-assets"`.
 */
export interface AnimationRouteProofAsset {
  readonly id: PromptAnimationId;
  readonly role: "character" | "set" | "prop" | "audio" | "other";
  readonly typedAsset: boolean;
  readonly source: "aura-assets" | "placeholder" | "runtime-generated" | "unknown";
  readonly url?: string | undefined;
  readonly checksum?: string | undefined;
  readonly ready: boolean;
  readonly issues?: readonly string[] | undefined;
}

/**
 * What was observed for one shot of the route: its time range in seconds, which characters were expected and which
 * were visible, the captions, gestures and viseme cues shown, and the sampled frames.
 */
export interface AnimationRouteProofShot {
  readonly id: PromptAnimationId;
  readonly startTime: PromptAnimationSeconds;
  readonly endTime: PromptAnimationSeconds;
  /** Characters the shot should show. Each must also be in `visibleCharacterIds`. */
  readonly expectedCharacterIds: readonly PromptAnimationId[];
  readonly visibleCharacterIds: readonly PromptAnimationId[];
  readonly captionIds: readonly PromptAnimationId[];
  readonly gestureIds: readonly PromptAnimationId[];
  readonly visemeCueIds: readonly PromptAnimationId[];
  /** Whether the shot's frames showed content. Must be true, with `frameCount` above 0. */
  readonly nonblank: boolean;
  readonly frameCount: number;
  readonly frameHashes: readonly string[];
}

/** One caption and whether the route actually drew it. Times are in seconds. */
export interface AnimationRouteProofCaption {
  readonly id: PromptAnimationId;
  readonly lineId?: PromptAnimationId | undefined;
  readonly text: string;
  readonly startTime: PromptAnimationSeconds;
  readonly endTime: PromptAnimationSeconds;
  readonly rendered: boolean;
}

/**
 * One mouth-motion cue of a character and whether the route drew it. A cue with mode `"missing-mouth-motion"` counts
 * as not rendered.
 */
export interface AnimationRouteProofViseme {
  readonly id: PromptAnimationId;
  readonly characterId: PromptAnimationId;
  readonly startTime: PromptAnimationSeconds;
  readonly endTime: PromptAnimationSeconds;
  readonly mode: "blendshape-lip-sync" | "primitive-mouth-card" | "amplitude-only" | "manual" | "missing-mouth-motion";
  readonly rendered: boolean;
}

/** One character gesture and whether the route drew it. Times are in seconds. */
export interface AnimationRouteProofGesture {
  readonly id: PromptAnimationId;
  readonly characterId: PromptAnimationId;
  readonly state: string;
  readonly startTime: PromptAnimationSeconds;
  readonly endTime: PromptAnimationSeconds;
  readonly rendered: boolean;
}

/**
 * What the route rendered overall. The proof needs `nonblank` with `frameCount` above 0, and fails when any of
 * `sourceOnly`, `notTrue3D`, `debugOverlaysVisible` or `routeChromeVisible` is true.
 */
export interface AnimationRouteProofRenderState {
  readonly frameCount: number;
  readonly nonblank: boolean;
  readonly sourceOnly?: boolean | undefined;
  readonly notTrue3D?: boolean | undefined;
  readonly debugOverlaysVisible?: boolean | undefined;
  readonly routeChromeVisible?: boolean | undefined;
}

/**
 * Which playback controls the route offers. The proof requires play, pause, scrub and shot jump; the caption, mute,
 * reduced-motion and reduced-flash flags are recorded and not checked.
 */
export interface AnimationRouteProofPlaybackState {
  readonly canPlay: boolean;
  readonly canPause: boolean;
  readonly canScrub: boolean;
  readonly canJumpShots: boolean;
  readonly captionsToggle: boolean;
  readonly muteToggle: boolean;
  readonly reducedMotion: boolean;
  readonly reducedFlash: boolean;
}

/**
 * One of the 14 checks of a route proof: its id, whether it passed, and the message used for the issue when it did
 * not.
 */
export interface AnimationRouteReadinessCheck {
  readonly id: string;
  readonly passed: boolean;
  readonly message: string;
}

/**
 * A record that an animation route was observed playing an episode: its assets, shots, captions, visemes and
 * gestures, the render and playback state, the checks run on them and the verdict. Made by
 * `createAnimationRouteProof`.
 */
export interface AnimationRouteProof {
  readonly artifact: "animation-route-proof";
  readonly schemaVersion: typeof animationRouteProofSchemaVersion;
  readonly contractId: string;
  readonly episodeId: PromptAnimationId;
  readonly generatedAt?: string | undefined;
  readonly route: string;
  readonly duration: PromptAnimationSeconds;
  readonly frameRate: PromptAnimationFrameRate;
  readonly assets: readonly AnimationRouteProofAsset[];
  readonly shots: readonly AnimationRouteProofShot[];
  readonly captions: readonly AnimationRouteProofCaption[];
  readonly visemes: readonly AnimationRouteProofViseme[];
  readonly gestures: readonly AnimationRouteProofGesture[];
  readonly render: AnimationRouteProofRenderState;
  readonly playback: AnimationRouteProofPlaybackState;
  readonly routeErrors: readonly string[];
  /** All 14 readiness checks in a fixed order, passed or not. */
  readonly checks: readonly AnimationRouteReadinessCheck[];
  /**
   * One error per failed check, coded `animation-route-<check id>`, plus one `animation-route-error` per route error.
   */
  readonly issues: readonly PromptAnimationValidationIssue[];
  readonly status: AnimationRouteProofStatus;
}

/**
 * What you observed on an animation route, as input to `createAnimationRouteProof`. Captions, visemes and gestures
 * are optional in the type but the proof fails without at least one rendered entry of each.
 */
export interface CreateAnimationRouteProofInput {
  readonly episodeId: PromptAnimationId;
  readonly route: string;
  /** Length of the episode in seconds. */
  readonly duration: PromptAnimationSeconds;
  readonly frameRate: PromptAnimationFrameRate;
  readonly generatedAt?: string | undefined;
  readonly assets: readonly AnimationRouteProofAsset[];
  readonly shots: readonly AnimationRouteProofShot[];
  readonly captions?: readonly AnimationRouteProofCaption[] | undefined;
  readonly visemes?: readonly AnimationRouteProofViseme[] | undefined;
  readonly gestures?: readonly AnimationRouteProofGesture[] | undefined;
  readonly render: AnimationRouteProofRenderState;
  readonly playback: AnimationRouteProofPlaybackState;
  /** Errors the route raised, for example console errors. Any entry fails the proof. */
  readonly routeErrors?: readonly string[] | undefined;
}

/**
 * Turns observations of an animation route into a proof with a verdict. It runs 14 checks: a route path, at least two
 * ready typed character assets and one set asset, at least one shot, every expected character visible, nonblank shots
 * and render, rendered captions, visemes and gestures, no debug overlay or page chrome, play, pause, scrub and
 * shot-jump controls, and no route errors. It only evaluates the data you pass; it does not open the route.
 *
 * @example
 * import { createAnimationRouteProof } from "@aura3d/engine/devtools";
 *
 * const asset = (id: string, role: "character" | "set") => ({ id, role, typedAsset: true, source: "aura-assets" as const, ready: true });
 * const proof = createAnimationRouteProof({
 *   episodeId: "moon-garden-01", route: "/episodes/moon-garden", duration: 4, frameRate: 30, render: { frameCount: 120, nonblank: true },
 *   assets: [asset("pip", "character"), asset("nova", "character"), asset("garden", "set")],
 *   shots: [{ id: "shot-1", startTime: 0, endTime: 4, expectedCharacterIds: ["pip", "nova"], visibleCharacterIds: ["pip", "nova"],
 *     captionIds: ["c1"], gestureIds: ["g1"], visemeCueIds: ["v1"], nonblank: true, frameCount: 120, frameHashes: ["a1", "b2"] }],
 *   captions: [{ id: "c1", text: "Look, a seed!", startTime: 0, endTime: 4, rendered: true }],
 *   visemes: [{ id: "v1", characterId: "pip", startTime: 0, endTime: 4, mode: "primitive-mouth-card", rendered: true }],
 *   gestures: [{ id: "g1", characterId: "pip", state: "small-wave", startTime: 0.5, endTime: 2, rendered: true }],
 *   playback: { canPlay: true, canPause: true, canScrub: true, canJumpShots: true, captionsToggle: true, muteToggle: true, reducedMotion: true, reducedFlash: true }
 * });
 * console.log(proof.status, proof.checks.length); // "pass" 14
 */
export function createAnimationRouteProof(input: CreateAnimationRouteProofInput): AnimationRouteProof {
  const checks = createAnimationRouteReadinessChecks(input);
  const issues = checks
    .filter((check) => !check.passed)
    .map((check) => createPromptAnimationIssue("error", `animation-route-${check.id}`, check.message));
  for (const error of input.routeErrors ?? []) {
    issues.push(createPromptAnimationIssue("error", "animation-route-error", error));
  }

  return {
    artifact: "animation-route-proof",
    schemaVersion: animationRouteProofSchemaVersion,
    contractId: promptAnimationContractVersion,
    episodeId: input.episodeId,
    generatedAt: input.generatedAt,
    route: input.route,
    duration: input.duration,
    frameRate: input.frameRate,
    assets: input.assets,
    shots: input.shots,
    captions: input.captions ?? [],
    visemes: input.visemes ?? [],
    gestures: input.gestures ?? [],
    render: input.render,
    playback: input.playback,
    routeErrors: input.routeErrors ?? [],
    checks,
    issues,
    status: issues.some((issue) => issue.severity === "error") ? "fail" : "pass"
  };
}

/**
 * Checks a stored route proof before it is trusted: returns an error when its schema version is not the current one
 * or its status is not `"pass"`, followed by the proof's own issues. An empty array means the proof is valid and
 * passed. The checks are not run again.
 *
 * @example
 * import { createAnimationRouteProof, validateAnimationRouteProof } from "@aura3d/engine/devtools";
 *
 * const proof = createAnimationRouteProof({
 *   episodeId: "moon-garden-01", route: "/episodes/moon-garden", duration: 4, frameRate: 30,
 *   assets: [], shots: [],
 *   render: { frameCount: 0, nonblank: false },
 *   playback: { canPlay: true, canPause: true, canScrub: false, canJumpShots: false, captionsToggle: true, muteToggle: true, reducedMotion: true, reducedFlash: true },
 *   routeErrors: ["TypeError: scene is undefined"]
 * });
 * const issues = validateAnimationRouteProof(proof);
 * console.log(proof.status, issues[0]?.code); // "fail" "animation-route-proof-status-fail"
 * for (const issue of issues) console.error(issue.code, issue.message);
 */
export function validateAnimationRouteProof(proof: AnimationRouteProof): readonly PromptAnimationValidationIssue[] {
  const issues: PromptAnimationValidationIssue[] = [];
  if (proof.schemaVersion !== animationRouteProofSchemaVersion) {
    issues.push(
      createPromptAnimationIssue(
        "error",
        "animation-route-proof-schema-version-unknown",
        `Unknown animation route proof schema "${proof.schemaVersion}".`
      )
    );
  }
  if (proof.status !== "pass") {
    issues.push(createPromptAnimationIssue("error", "animation-route-proof-status-fail", "Animation route proof did not pass."));
  }
  return [...issues, ...proof.issues];
}

function createAnimationRouteReadinessChecks(input: CreateAnimationRouteProofInput): readonly AnimationRouteReadinessCheck[] {
  const characterAssets = input.assets.filter((asset) => asset.role === "character");
  const setAssets = input.assets.filter((asset) => asset.role === "set");
  const typedAssetFailures = input.assets.filter((asset) => !asset.typedAsset || !asset.ready || asset.source !== "aura-assets");
  const missingShotCharacters = input.shots.flatMap((shot) =>
    shot.expectedCharacterIds.filter((characterId) => !shot.visibleCharacterIds.includes(characterId)).map((characterId) => ({
      shotId: shot.id,
      characterId
    }))
  );
  const missingRenderedCaptions = (input.captions ?? []).filter((caption) => !caption.rendered);
  const missingRenderedVisemes = (input.visemes ?? []).filter((viseme) => !viseme.rendered || viseme.mode === "missing-mouth-motion");
  const missingRenderedGestures = (input.gestures ?? []).filter((gesture) => !gesture.rendered);

  return [
    {
      id: "route-present",
      passed: input.route.length > 0,
      message: "Animation route URL/path is required."
    },
    {
      id: "typed-character-assets",
      passed: characterAssets.length >= 2 && typedAssetFailures.filter((asset) => asset.role === "character").length === 0,
      message: "Route proof requires at least two ready typed character assets from aura-assets."
    },
    {
      id: "typed-set-assets",
      passed: setAssets.length >= 1 && typedAssetFailures.filter((asset) => asset.role === "set").length === 0,
      message: "Route proof requires at least one ready typed set asset from aura-assets."
    },
    {
      id: "shots-present",
      passed: input.shots.length > 0,
      message: "Route proof requires at least one shot."
    },
    {
      id: "shot-characters-visible",
      passed: missingShotCharacters.length === 0,
      message: `Expected characters must be visible in every shot; ${missingShotCharacters.length} missing visibility records.`
    },
    {
      id: "shot-nonblank",
      passed: input.shots.every((shot) => shot.nonblank && shot.frameCount > 0),
      message: "Every shot must be nonblank and contain sampled frames."
    },
    {
      id: "captions-rendered",
      passed: (input.captions?.length ?? 0) > 0 && missingRenderedCaptions.length === 0,
      message: "Route proof requires rendered captions."
    },
    {
      id: "visemes-rendered",
      passed: (input.visemes?.length ?? 0) > 0 && missingRenderedVisemes.length === 0,
      message: "Route proof requires rendered viseme or mouth-motion cues."
    },
    {
      id: "gestures-rendered",
      passed: (input.gestures?.length ?? 0) > 0 && missingRenderedGestures.length === 0,
      message: "Route proof requires rendered character gestures."
    },
    {
      id: "render-nonblank",
      passed: input.render.nonblank && input.render.frameCount > 0,
      message: "Route render state must be nonblank and have frames."
    },
    {
      id: "not-source-only",
      passed: input.render.sourceOnly !== true && input.render.notTrue3D !== true,
      message: "Source-only or not-true-3D routes cannot satisfy 1.1 animation route proof."
    },
    {
      id: "no-export-overlays",
      passed: input.render.debugOverlaysVisible !== true && input.render.routeChromeVisible !== true,
      message: "Export route proof must not include debug overlays or route chrome."
    },
    {
      id: "playback-controls",
      passed: input.playback.canPlay && input.playback.canPause && input.playback.canScrub && input.playback.canJumpShots,
      message: "Route proof requires play, pause, scrub, and shot-jump controls."
    },
    {
      id: "route-errors",
      passed: (input.routeErrors?.length ?? 0) === 0,
      message: "Route proof must have no route errors."
    }
  ];
}
