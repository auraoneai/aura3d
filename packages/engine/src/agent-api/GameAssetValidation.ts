import type { AuraAssetRef, AuraVec3 } from "./nodes/types.js";
import { animation } from "./nodes/animation.js";
import { material } from "./nodes/material.js";
import { boundsFromSize } from "./SceneGroundingUtils.js";

/**
 * Version string of the game asset validation contract, `"aura-game-asset-validation/1.0.5"`. It is written to the
 * `contractId` of every manifest and report this module creates, so a stored report can be matched to the rules that
 * produced it.
 */
export const gameAssetValidationContractVersion = "aura-game-asset-validation/1.0.5" as const;

/** The literal type of `gameAssetValidationContractVersion`. */
export type GameAssetValidationContractVersion = typeof gameAssetValidationContractVersion;
/**
 * Severity of a validation issue. `validateGameAssetReadiness` emits `"error"` for a failed check and `"warning"` for
 * a check that warned or had nothing to check; `"info"` is for issues you create yourself.
 */
export type GameAssetValidationSeverity = "info" | "warning" | "error";
/**
 * Outcome of one check, and of a whole report: `"pass"`, `"warn"` (acceptable, with a caveat), `"fail"`, or
 * `"missing"` (the manifest does not declare the data the check needs). A report ignores `"missing"` for its `ready`
 * flag unless the policy makes that data required, in which case the check fails instead.
 */
export type GameAssetValidationStatus = "pass" | "warn" | "fail" | "missing";
/**
 * The model formats the format check accepts. A manifest may also give a MIME-like string: one containing
 * `gltf-binary` counts as `glb` and one containing `gltf+json` as `gltf`, ignoring case and a leading dot.
 */
export type GameAssetModelFormat = "glb" | "gltf";
/** A signed model axis, used to say which way an asset's up and forward directions point. */
export type GameAssetAxis = "x" | "y" | "z" | "-x" | "-y" | "-z";
/**
 * Where a bounding box came from: the asset's own metadata, an inspection tool, a hand-written value or a measurement
 * at run time. Recorded for the reader; no check depends on it.
 */
export type GameAssetBoundsSource = "asset-metadata" | "inspector" | "manual" | "runtime";
/**
 * Review state of an asset's provenance. Only `"approved"` lets the provenance check pass without a warning, and
 * `"rejected"` makes it fail or count as missing.
 */
export type GameAssetApprovalStatus = "draft" | "needs-review" | "approved" | "rejected";
/**
 * What an asset is for in a game. Stored in `GameAssetIntendedUse`; the validator only checks that an intended use is
 * declared.
 */
export type GameAssetUsageKind = "fighter" | "npc" | "arena" | "prop" | "weapon" | "animation-character" | "product" | "environment";
/**
 * The role a main game asset plays, which selects the size limits and requirements of
 * `createPrimaryGameAssetValidationPolicy`. Only `"hero-character"` requires a skeleton and checks that clips are
 * declared.
 */
export type GamePrimaryAssetRole = "hero-character" | "hero-vehicle" | "race-track" | "platformer-stage" | "playable-world" | "particle-emitter";
/**
 * A gameplay meaning for an animation clip, such as `"idle"` or `"light"` (light attack). A policy asks for clips by
 * role, so clip names can differ between assets.
 */
export type GameAssetAnimationRole =
  | "idle"
  | "walk"
  | "walk-forward"
  | "walk-back"
  | "run"
  | "jump"
  | "land"
  | "dash"
  | "guard"
  | "light"
  | "heavy"
  | "special"
  | "super"
  | "hit"
  | "stun"
  | "knockdown"
  | "win"
  | "lose"
  | "speak"
  | "emote";

/**
 * One problem found by validation: a severity, a stable `code` (the id of the check that raised it, for example
 * `"bounds.height"`), and a readable message.
 */
export interface GameAssetValidationIssue {
  readonly severity: GameAssetValidationSeverity;
  readonly code: string;
  readonly message: string;
  /** Id of the asset the issue is about, when it concerns one asset. */
  readonly assetId?: string | undefined;
  /** Location inside the manifest or file that the issue refers to, when the creator supplies one. */
  readonly path?: string | undefined;
  /** Suggested fix, when the creator supplies one. */
  readonly hint?: string | undefined;
}

/**
 * The result of one validation rule. `id` names the rule (for example `"asset.file-size"` or
 * `"animation.required.idle"`), `status` is its outcome, and `metrics` carries the measured value and the limits it
 * was compared with.
 */
export interface GameAssetValidationCheck {
  readonly id: string;
  readonly status: GameAssetValidationStatus;
  readonly message: string;
  readonly assetId?: string | undefined;
  readonly metrics?: Record<string, number | string | boolean> | undefined;
}

/**
 * An axis-aligned bounding box of a model in its own space, in metres. `size` is `[width (x), height (y), depth
 * (z)]`. `min` is needed for the grounded-pivot check, which looks at `min[1]`.
 */
export interface GameAssetBounds {
  readonly center: AuraVec3;
  readonly size: AuraVec3;
  readonly min?: AuraVec3 | undefined;
  readonly max?: AuraVec3 | undefined;
  /**
   * Bounding-sphere radius. The `[width, height, depth]` shorthand sets it to half the box diagonal; no check reads
   * it.
   */
  readonly radius?: number | undefined;
  readonly source: GameAssetBoundsSource;
}

/**
 * How a model is oriented in its file: which axis is up, which is forward, a unit scale and the kind of pivot. The
 * orientation checks read `upAxis`, `forwardAxis`, `pivot` and `unitScale`; `origin` and `notes` are carried through.
 */
export interface GameAssetOrientation {
  readonly upAxis: GameAssetAxis;
  readonly forwardAxis: GameAssetAxis;
  /**
   * A scale factor for the model's units. This module only checks that it lies inside the policy range (default 0.001
   * to 1000) and does not apply it; the check is skipped when it is absent.
   */
  readonly unitScale?: number | undefined;
  /** Declared kind of pivot. When present it must be one of the kinds the policy accepts. */
  readonly pivot?: "center" | "feet" | "grounded" | "custom" | undefined;
  readonly origin?: AuraVec3 | undefined;
  readonly notes?: readonly string[] | undefined;
}

/**
 * Where an asset came from and under what licence. The provenance check needs `license` or `licenseUrl`, fails when
 * `commercialUse` is `false` or `approvalStatus` is `"rejected"`, and passes without a warning only when
 * `approvalStatus` is `"approved"`.
 */
export interface GameAssetProvenance {
  readonly title?: string | undefined;
  readonly creator?: string | undefined;
  readonly sourceName?: string | undefined;
  readonly sourceUrl?: string | undefined;
  readonly license?: string | undefined;
  readonly licenseUrl?: string | undefined;
  readonly attribution?: string | undefined;
  readonly commercialUse?: boolean | undefined;
  readonly modifications?: readonly string[] | undefined;
  /** Hash of the model file. A manifest built from an asset ref copies the asset's `hash` here. */
  readonly fileHash?: string | undefined;
  readonly approvalStatus?: GameAssetApprovalStatus | undefined;
  readonly notes?: readonly string[] | undefined;
}

/**
 * A preview image of an asset. The thumbnail check passes when `url` or `path` is set; size and hash are recorded for
 * the reader.
 */
export interface GameAssetThumbnail {
  readonly url?: string | undefined;
  readonly path?: string | undefined;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly hash?: string | undefined;
}

/**
 * What is known about a model's skeleton. The skeleton check passes when `present` is true and `missingRequiredBones`
 * is empty or absent; the other fields are carried through and not checked.
 */
export interface GameAssetSkeletonReadiness {
  readonly present: boolean;
  readonly joints?: number | undefined;
  readonly rootJoint?: string | undefined;
  readonly humanoid?: boolean | undefined;
  readonly retargetable?: boolean | undefined;
  /** Names of bones the game needs that the rig lacks. Any entry fails the skeleton check. */
  readonly missingRequiredBones?: readonly string[] | undefined;
  readonly notes?: readonly string[] | undefined;
}

/**
 * A named moment inside a clip, for example the frame an attack connects. A clip requirement can ask for an event by
 * name; only `name` is checked.
 */
export interface GameAssetAnimationEvent {
  readonly name: string;
  readonly time: number;
  readonly frame?: number | undefined;
}

/**
 * What is known about one animation clip of a model. A clip listed without a `duration` fails the duration check, so
 * give durations for every clip you declare. The checks read `name`, `role`, `duration` and `events`.
 */
export interface GameAssetAnimationClipReadiness {
  readonly name: string;
  /** Gameplay meaning of the clip. A requirement for a role also matches a clip whose name contains the role text. */
  readonly role?: GameAssetAnimationRole | undefined;
  /** Length in seconds. Must be above 0 and at least the policy's `minimumDuration` (default 1/30 s). */
  readonly duration?: number | undefined;
  readonly tracks?: number | undefined;
  readonly frameRate?: number | undefined;
  readonly loop?: boolean | undefined;
  readonly retargetable?: boolean | undefined;
  readonly events?: readonly GameAssetAnimationEvent[] | undefined;
  readonly status?: GameAssetValidationStatus | undefined;
  readonly notes?: readonly string[] | undefined;
}

/**
 * What is known about one material of a model. The material check fails when any material has `visible: false`,
 * `opacity: 0` or `readable: false`.
 */
export interface GameAssetMaterialReadiness {
  readonly name: string;
  readonly visible?: boolean | undefined;
  readonly opacity?: number | undefined;
  readonly baseColor?: string | undefined;
  readonly emissive?: string | undefined;
  readonly metallic?: number | undefined;
  readonly roughness?: number | undefined;
  readonly doubleSided?: boolean | undefined;
  readonly textureSlots?: readonly string[] | undefined;
  /** `false` fails the material check. What counts as readable is decided by whoever fills in the manifest. */
  readonly readable?: boolean | undefined;
  readonly notes?: readonly string[] | undefined;
}

/**
 * What is known about one texture of a model. With `maxTextureDimension` in the policy, the larger of `width` and
 * `height` (pixels) is compared with it, and a texture without dimensions is reported as missing. The other fields
 * are not checked.
 */
export interface GameAssetTextureReadiness {
  readonly name: string;
  readonly uri?: string | undefined;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly format?: string | undefined;
  readonly colorSpace?: "srgb" | "linear" | "unknown" | undefined;
  readonly bytes?: number | undefined;
  readonly embedded?: boolean | undefined;
}

/**
 * What an asset is meant for: its kind, the routes that use it and notes on how the game uses it. The validator
 * checks only that an intended use is declared, not its contents.
 */
export interface GameAssetIntendedUse {
  readonly kind: GameAssetUsageKind;
  readonly routes?: readonly string[] | undefined;
  readonly runtimeMutable?: boolean | undefined;
  readonly needsAnimations?: boolean | undefined;
  readonly targetHeightMeters?: number | undefined;
  readonly notes?: readonly string[] | undefined;
}

/**
 * Everything known about one model asset that decides whether a game can use it: the file, provenance, bounds,
 * orientation, skeleton, clips, materials, textures and intended use. It is the input of
 * `validateGameAssetReadiness`; build one with `createGameAssetReadinessManifest` or write it by hand.
 */
export interface GameAssetReadinessManifest<TAsset extends AuraAssetRef<"model"> = AuraAssetRef<"model">> {
  readonly kind: "aura-game-asset-readiness-manifest";
  /** Contract version the manifest was written for, normally `gameAssetValidationContractVersion`. */
  readonly contractId: GameAssetValidationContractVersion | string;
  /** The typed model asset the manifest describes. A value that is not a typed model ref fails the first check. */
  readonly asset: TAsset;
  readonly displayName?: string | undefined;
  /** The model file: its URL, format (`"glb"` or `"gltf"`), size in bytes and hash. */
  readonly file: {
    readonly url: string;
    readonly format: GameAssetModelFormat | string;
    readonly sizeBytes?: number | undefined;
    readonly hash?: string | undefined;
  };
  readonly provenance?: GameAssetProvenance | undefined;
  readonly thumbnail?: GameAssetThumbnail | undefined;
  readonly bounds?: GameAssetBounds | undefined;
  readonly orientation?: GameAssetOrientation | undefined;
  readonly skeleton?: GameAssetSkeletonReadiness | undefined;
  readonly animations?: readonly GameAssetAnimationClipReadiness[] | undefined;
  /** Names of the model's morph targets (blend shapes). */
  readonly morphTargets?: readonly string[] | undefined;
  readonly materials?: readonly GameAssetMaterialReadiness[] | undefined;
  readonly textures?: readonly GameAssetTextureReadiness[] | undefined;
  readonly intendedUse?: GameAssetIntendedUse | undefined;
  readonly notes?: readonly string[] | undefined;
  /** Caller-supplied timestamp of when the manifest was produced. */
  readonly generatedAt?: string | undefined;
}

/**
 * Data to add to, or use in place of, what `createGameAssetReadinessManifest` reads from the asset ref. Anything left
 * out is taken from the asset where the asset carries it, and stays undefined otherwise.
 */
export interface CreateGameAssetReadinessManifestOptions {
  readonly displayName?: string | undefined;
  /** Overrides for single file fields; the others come from the asset's `url`, `format`, `sizeBytes` and `hash`. */
  readonly file?: Partial<GameAssetReadinessManifest["file"]> | undefined;
  readonly provenance?: GameAssetProvenance | undefined;
  readonly thumbnail?: GameAssetThumbnail | undefined;
  /**
   * Full bounds, or a `[width, height, depth]` size in metres that is expanded to a box standing on the ground.
   * Default: the asset's `bounds`.
   */
  readonly bounds?: GameAssetBounds | AuraVec3 | undefined;
  readonly orientation?: GameAssetOrientation | undefined;
  readonly skeleton?: GameAssetSkeletonReadiness | undefined;
  /** Clips as objects, or bare names. Default: the clip names in the asset metadata, which carry no duration. */
  readonly animations?: readonly (GameAssetAnimationClipReadiness | string)[] | undefined;
  readonly morphTargets?: readonly string[] | undefined;
  /**
   * Materials as objects, or bare names that are taken as visible and readable. Default: the asset metadata names.
   */
  readonly materials?: readonly (GameAssetMaterialReadiness | string)[] | undefined;
  /** Textures as objects, or bare names. Default: the texture names in the asset metadata. */
  readonly textures?: readonly (GameAssetTextureReadiness | string)[] | undefined;
  readonly intendedUse?: GameAssetIntendedUse | undefined;
  readonly notes?: readonly string[] | undefined;
  readonly generatedAt?: string | undefined;
}

/**
 * Size and placement limits for the bounds checks, in metres. Width is the x size, height the y size and depth the z
 * size. A limit left out is not checked.
 */
export interface GameAssetBoundsPolicy {
  readonly minWidth?: number | undefined;
  readonly maxWidth?: number | undefined;
  readonly minHeight?: number | undefined;
  readonly maxHeight?: number | undefined;
  readonly minDepth?: number | undefined;
  readonly maxDepth?: number | undefined;
  /** Upper limit for the largest of width, height and depth. */
  readonly maxDimension?: number | undefined;
  /** Upper limit for the horizontal (x, z) distance of the box centre from the model origin. */
  readonly maxOriginOffset?: number | undefined;
  /** Adds a check that the bottom of the box (`min[1]`) is within `groundTolerance` of 0. */
  readonly requireGroundedPivot?: boolean | undefined;
  /** Allowed distance of the box bottom from the ground plane. Default 0.08. */
  readonly groundTolerance?: number | undefined;
}

/**
 * Expected orientation for the orientation checks. Defaults when a field is left out: up `"y"`, forward `"z"` or
 * `"-z"`, pivot `"feet"`, `"grounded"` or `"center"`, unit scale 0.001 to 1000.
 */
export interface GameAssetOrientationPolicy {
  readonly upAxis?: GameAssetAxis | undefined;
  /** One accepted forward axis, or several. */
  readonly forwardAxis?: GameAssetAxis | readonly GameAssetAxis[] | undefined;
  /** Accepted pivot kinds. Checked only when the manifest declares a pivot. */
  readonly pivot?: GameAssetOrientation["pivot"] | readonly NonNullable<GameAssetOrientation["pivot"]>[] | undefined;
  readonly minUnitScale?: number | undefined;
  readonly maxUnitScale?: number | undefined;
}

/** One clip a policy requires, found by `role` or by `name` (case-insensitive), with optional extra conditions. */
export interface GameAssetClipRequirement {
  readonly role?: GameAssetAnimationRole | undefined;
  readonly name?: string | undefined;
  /** Shortest accepted length of this clip in seconds. */
  readonly minimumDuration?: number | undefined;
  /** Event names the clip must contain. */
  readonly requireEvents?: readonly string[] | undefined;
}

/** Rules for the animation checks. */
export interface GameAssetAnimationPolicy {
  /** Clips that must exist. A string that is a known role is matched as a role, any other string as a clip name. */
  readonly requiredClips?: readonly (GameAssetAnimationRole | string | GameAssetClipRequirement)[] | undefined;
  /** Adds a check that reports `"missing"` when the manifest declares no clips. Default true. */
  readonly requireNonEmptyClips?: boolean | undefined;
  /** Shortest accepted length of every declared clip, in seconds. Default 1/30. */
  readonly minimumDuration?: number | undefined;
}

/**
 * The rules `validateGameAssetReadiness` applies. With an empty policy nothing is required: undeclared data is
 * reported as `"missing"` warnings and only wrong data fails. Each `require*` flag turns the matching missing data
 * into a failure.
 */
export interface GameAssetValidationPolicy {
  /** Upper limit for the model file size in bytes. Without it any declared size passes. */
  readonly maxFileSizeBytes?: number | undefined;
  /** Fail when the manifest has no `file.sizeBytes`. */
  readonly requireFileSize?: boolean | undefined;
  readonly requireBounds?: boolean | undefined;
  readonly requireOrientation?: boolean | undefined;
  readonly requireSkeleton?: boolean | undefined;
  readonly requireThumbnail?: boolean | undefined;
  readonly requireProvenance?: boolean | undefined;
  readonly requireIntendedUse?: boolean | undefined;
  /** Fail when the manifest lists no materials. A hidden or unreadable material fails with or without this flag. */
  readonly requireReadableMaterials?: boolean | undefined;
  /** Upper limit in pixels for the larger side of every texture. */
  readonly maxTextureDimension?: number | undefined;
  readonly bounds?: GameAssetBoundsPolicy | undefined;
  readonly orientation?: GameAssetOrientationPolicy | undefined;
  readonly animation?: GameAssetAnimationPolicy | undefined;
}

/**
 * The result of validating one manifest: every check in the order it ran, the issues derived from them, a count
 * summary and the `ready` verdict.
 */
export interface GameAssetValidationReport<TAsset extends AuraAssetRef<"model"> = AuraAssetRef<"model">> {
  readonly kind: "aura-game-asset-validation-report";
  readonly contractId: GameAssetValidationContractVersion | string;
  readonly asset: TAsset;
  readonly assetId: TAsset["id"];
  readonly manifest: GameAssetReadinessManifest<TAsset>;
  /** True when no issue is an error. Warnings and missing data do not block readiness. */
  readonly ready: boolean;
  /** Counts for the report. `status` is `"fail"` with any error, `"warn"` with only warnings, else `"pass"`. */
  readonly summary: {
    readonly status: GameAssetValidationStatus;
    readonly checks: number;
    readonly errors: number;
    readonly warnings: number;
    readonly animationClips: number;
    readonly materials: number;
    readonly textures: number;
  };
  readonly checks: readonly GameAssetValidationCheck[];
  /** One issue per check that failed (error) or that warned or found nothing to check (warning). */
  readonly issues: readonly GameAssetValidationIssue[];
}

/**
 * The 15 clip roles a fighting-game character is expected to have, from `"idle"` to `"lose"`. It is the default
 * `requiredClips` of `createQuaterniusGameReadyFighterValidationPolicy`.
 */
export const fightingGameAnimationRoles = [
  "idle",
  "walk-forward",
  "walk-back",
  "jump",
  "land",
  "dash",
  "guard",
  "light",
  "heavy",
  "special",
  "hit",
  "stun",
  "knockdown",
  "win",
  "lose"
] as const satisfies readonly GameAssetAnimationRole[];

/** The source family of the Quaternius fighter contract; always `"quaternius"`. */
export type QuaterniusGameReadyFighterSourceFamily = "quaternius";

/**
 * The shape of `quaterniusGameReadyFighterValidationContract`: a description of what a Quaternius-derived fighter
 * asset must satisfy.
 */
export interface QuaterniusGameReadyFighterValidationContract {
  readonly kind: "aura3d-quaternius-game-ready-fighter-validation-contract";
  readonly contractId: GameAssetValidationContractVersion;
  readonly sourceFamily: QuaterniusGameReadyFighterSourceFamily;
  readonly intendedUse: "fighter";
  /** The requirements in plain sentences, for display in a report. */
  readonly requiredChecks: readonly string[];
  /** The clip roles the fighter must provide. */
  readonly requiredAnimationRoles: readonly GameAssetAnimationRole[];
  /** A sentence stating what passing this contract does and does not prove. */
  readonly evidenceBoundary: string;
}

/**
 * A readable description of the Quaternius fighter contract: its required checks as sentences, the 15 required clip
 * roles and a statement of what the contract proves. It is data for documents and reports;
 * `validateQuaterniusGameReadyFighterAsset` enforces the rules through its policy and does not read this list.
 */
export const quaterniusGameReadyFighterValidationContract = {
  kind: "aura3d-quaternius-game-ready-fighter-validation-contract",
  contractId: gameAssetValidationContractVersion,
  sourceFamily: "quaternius",
  intendedUse: "fighter",
  requiredChecks: [
    "typed Aura model asset reference",
    "Quaternius-derived provenance",
    "GLB or glTF model format",
    "browser-sized payload",
    "humanoid skeleton and retargetable rig metadata",
    "grounded pivot and fighting-game bounds",
    "forward-facing orientation before runtime mirroring",
    "readable visible materials",
    "texture dimension budget",
    "thumbnail or first-frame capture path",
    "named fighting animation clips with non-empty tracks",
    "clip events for attack active frames when events are required"
  ],
  requiredAnimationRoles: fightingGameAnimationRoles,
  evidenceBoundary:
    "This is a source validation contract. A Quaternius-derived fighter is not evidence-ready until validate-game output, typed asset metadata, and retained runtime/browser evidence are archived."
} as const satisfies QuaterniusGameReadyFighterValidationContract;

/**
 * Returns the manifest it is given, unchanged. It type-checks a hand-written manifest against
 * `GameAssetReadinessManifest` while keeping its literal types; nothing is validated at run time.
 *
 * @example
 * import { defineModelAssets } from "@aura3d/engine";
 * import { defineGameAssetReadinessManifest, validateGameAssetReadiness } from "@aura3d/engine/devtools";
 *
 * const assets = defineModelAssets({ crate: { url: "/models/crate.glb", sha256: "1a".repeat(32) } });
 * const manifest = defineGameAssetReadinessManifest({
 *   kind: "aura-game-asset-readiness-manifest",
 *   contractId: "aura-game-asset-validation/1.0.5",
 *   asset: assets.refs.crate,
 *   file: { url: "/models/crate.glb", format: "glb", sizeBytes: 182_000 },
 *   bounds: { center: [0, 0.5, 0], size: [1, 1, 1], min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5], source: "manual" }
 * });
 * console.log(validateGameAssetReadiness(manifest).ready); // true
 */
export function defineGameAssetReadinessManifest<const TManifest extends GameAssetReadinessManifest>(
  manifest: TManifest
): TManifest {
  return manifest;
}

/**
 * Builds a readiness manifest for a typed model asset from the data on the asset ref (URL, format, size, hash,
 * bounds, licence, clip, material and texture names) plus the options. A `[width, height, depth]` size becomes a box
 * standing on the ground. Synchronous: it does not load or inspect the file, so skeleton, orientation and clip
 * durations are known only if you pass them.
 *
 * @example
 * import { defineModelAssets } from "@aura3d/engine";
 * import { createGameAssetReadinessManifest } from "@aura3d/engine/devtools";
 *
 * const assets = defineModelAssets({
 *   fighter: { url: "/models/fighter.glb", sha256: "5e".repeat(32), bounds: [0.9, 1.8, 0.5], sizeBytes: 3_400_000 }
 * });
 * const manifest = createGameAssetReadinessManifest(assets.refs.fighter, {
 *   orientation: { upAxis: "y", forwardAxis: "z", pivot: "feet" },
 *   animations: [{ name: "Idle", role: "idle", duration: 2.4, loop: true }],
 *   intendedUse: { kind: "fighter", routes: ["/arena"] }
 * });
 * console.log(manifest.file.sizeBytes, manifest.bounds?.min); // 3400000 [-0.45, 0, -0.25]
 */
export function createGameAssetReadinessManifest<TAsset extends AuraAssetRef<"model">>(
  asset: TAsset,
  options: CreateGameAssetReadinessManifestOptions = {}
): GameAssetReadinessManifest<TAsset> {
  const metadata = asset.metadata;
  const file = {
    url: options.file?.url ?? asset.url,
    format: options.file?.format ?? asset.format,
    sizeBytes: options.file?.sizeBytes ?? asset.sizeBytes,
    hash: options.file?.hash ?? asset.hash
  };
  const provenance = options.provenance ?? provenanceFromAsset(asset);
  const thumbnail = options.thumbnail ?? (metadata?.thumbnailUrl ? { url: metadata.thumbnailUrl } : undefined);
  return {
    kind: "aura-game-asset-readiness-manifest",
    contractId: gameAssetValidationContractVersion,
    asset,
    displayName: options.displayName,
    file,
    provenance,
    thumbnail,
    bounds: normalizeGameAssetBounds(options.bounds ?? asset.bounds, "asset-metadata"),
    orientation: options.orientation,
    skeleton: options.skeleton,
    animations: normalizeAnimationClips(options.animations ?? metadata?.animations),
    morphTargets: options.morphTargets,
    materials: normalizeMaterials(options.materials ?? metadata?.materials),
    textures: normalizeTextures(options.textures ?? metadata?.textures),
    intendedUse: options.intendedUse,
    notes: options.notes,
    generatedAt: options.generatedAt
  };
}

/**
 * Runs every readiness check on a manifest and returns a report: typed asset ref, GLB or glTF format, file size,
 * bounds, orientation, animation clips, skeleton, materials, textures, thumbnail, provenance and intended use. With
 * the default empty policy, undeclared data only warns; pass a policy to require it or to set limits. Pure and
 * synchronous. `report.ready` is true when no check failed.
 *
 * @example
 * import { defineModelAssets } from "@aura3d/engine";
 * import { createGameAssetReadinessManifest, validateGameAssetReadiness } from "@aura3d/engine/devtools";
 *
 * const assets = defineModelAssets({
 *   fighter: { url: "/models/fighter.glb", sha256: "5e".repeat(32), bounds: [0.9, 1.8, 0.5], sizeBytes: 3_400_000 }
 * });
 * const manifest = createGameAssetReadinessManifest(assets.refs.fighter);
 * const report = validateGameAssetReadiness(manifest, { requireSkeleton: true, maxFileSizeBytes: 2_000_000 });
 * console.log(report.ready, report.summary.status); // false "fail"
 * for (const issue of report.issues) console.log(issue.severity, issue.code, issue.message);
 */
export function validateGameAssetReadiness<TAsset extends AuraAssetRef<"model">>(
  manifest: GameAssetReadinessManifest<TAsset>,
  policy: GameAssetValidationPolicy = {}
): GameAssetValidationReport<TAsset> {
  const checks: GameAssetValidationCheck[] = [];
  const issues: GameAssetValidationIssue[] = [];
  const assetId = manifest.asset.id;

  pushCheck(checkTypedAsset(manifest), checks, issues);
  pushCheck(checkModelFormat(manifest), checks, issues);
  pushCheck(checkFileSize(manifest, policy), checks, issues);
  for (const check of evaluateGameAssetBounds(manifest, policy.bounds, policy.requireBounds)) pushCheck(check, checks, issues);
  for (const check of evaluateGameAssetOrientation(manifest, policy.orientation, policy.requireOrientation)) {
    pushCheck(check, checks, issues);
  }
  for (const check of evaluateGameAssetAnimationClips(manifest, policy.animation)) pushCheck(check, checks, issues);
  pushCheck(checkSkeleton(manifest, policy.requireSkeleton), checks, issues);
  pushCheck(checkMaterials(manifest, policy.requireReadableMaterials), checks, issues);
  for (const check of checkTextures(manifest, policy.maxTextureDimension)) pushCheck(check, checks, issues);
  pushCheck(checkThumbnail(manifest, policy.requireThumbnail), checks, issues);
  pushCheck(checkProvenance(manifest, policy.requireProvenance), checks, issues);
  pushCheck(checkIntendedUse(manifest, policy.requireIntendedUse), checks, issues);

  const errors = issues.filter((issue) => issue.severity === "error").length;
  const warnings = issues.filter((issue) => issue.severity === "warning").length;
  return {
    kind: "aura-game-asset-validation-report",
    contractId: gameAssetValidationContractVersion,
    asset: manifest.asset,
    assetId,
    manifest,
    ready: errors === 0,
    summary: {
      status: errors > 0 ? "fail" : warnings > 0 ? "warn" : "pass",
      checks: checks.length,
      errors,
      warnings,
      animationClips: manifest.animations?.length ?? 0,
      materials: manifest.materials?.length ?? 0,
      textures: manifest.textures?.length ?? 0
    },
    checks,
    issues
  };
}

/**
 * Returns the strict policy for a Quaternius-derived fighter: file up to 50 MiB, every `require*` flag on, textures
 * up to 4096 px, a grounded character 0.6 to 4 m tall facing `+z` with `y` up, and all 15 fighting clip roles.
 * Top-level overrides replace a value; `bounds`, `orientation` and `animation` overrides are merged key by key.
 *
 * @example
 * import { createQuaterniusGameReadyFighterValidationPolicy } from "@aura3d/engine/devtools";
 *
 * const policy = createQuaterniusGameReadyFighterValidationPolicy({
 *   maxTextureDimension: 2048,
 *   animation: { requiredClips: ["idle", "light", "heavy"] }
 * });
 * console.log(policy.maxFileSizeBytes, policy.bounds?.maxHeight, policy.animation?.requiredClips?.length); // 52428800 4 3
 */
export function createQuaterniusGameReadyFighterValidationPolicy(
  overrides: GameAssetValidationPolicy = {}
): GameAssetValidationPolicy {
  return {
    maxFileSizeBytes: overrides.maxFileSizeBytes ?? 50 * 1024 * 1024,
    requireFileSize: overrides.requireFileSize ?? true,
    requireBounds: overrides.requireBounds ?? true,
    requireOrientation: overrides.requireOrientation ?? true,
    requireSkeleton: overrides.requireSkeleton ?? true,
    requireThumbnail: overrides.requireThumbnail ?? true,
    requireProvenance: overrides.requireProvenance ?? true,
    requireIntendedUse: overrides.requireIntendedUse ?? true,
    requireReadableMaterials: overrides.requireReadableMaterials ?? true,
    maxTextureDimension: overrides.maxTextureDimension ?? 4096,
    bounds: {
      minWidth: 0.2,
      maxWidth: 4,
      minHeight: 0.6,
      maxHeight: 4,
      minDepth: 0.1,
      maxDepth: 4,
      maxDimension: 4,
      maxOriginOffset: 0.5,
      requireGroundedPivot: true,
      groundTolerance: 0.08,
      ...overrides.bounds
    },
    orientation: {
      upAxis: "y",
      forwardAxis: "z",
      pivot: ["feet", "grounded"],
      minUnitScale: 0.001,
      maxUnitScale: 1000,
      ...overrides.orientation
    },
    animation: {
      requireNonEmptyClips: true,
      minimumDuration: 1 / 30,
      requiredClips: fightingGameAnimationRoles,
      ...overrides.animation
    }
  };
}

/**
 * Returns the policy for a game's main asset in a given role. All roles require file size (up to 90 MiB), bounds,
 * provenance and readable materials, with textures up to 8192 px; `"hero-character"` also requires a skeleton and
 * warns when no clip is declared. The size limits depend on the role, from a particle emitter to a whole track.
 * Top-level overrides replace a value; `bounds`, `orientation` and `animation` overrides are merged key by key.
 *
 * @example
 * import { createPrimaryGameAssetValidationPolicy } from "@aura3d/engine/devtools";
 *
 * const policy = createPrimaryGameAssetValidationPolicy("hero-vehicle", {
 *   maxFileSizeBytes: 20 * 1024 * 1024,
 *   bounds: { maxDimension: 12 }
 * });
 * console.log(policy.requireSkeleton, policy.bounds?.minWidth, policy.bounds?.maxDimension); // false 0.25 12
 */
export function createPrimaryGameAssetValidationPolicy(
  role: GamePrimaryAssetRole,
  overrides: GameAssetValidationPolicy = {}
): GameAssetValidationPolicy {
  const base: GameAssetValidationPolicy = {
    maxFileSizeBytes: overrides.maxFileSizeBytes ?? 90 * 1024 * 1024,
    requireFileSize: overrides.requireFileSize ?? true,
    requireBounds: overrides.requireBounds ?? true,
    requireOrientation: overrides.requireOrientation ?? false,
    requireSkeleton: overrides.requireSkeleton ?? role === "hero-character",
    requireThumbnail: overrides.requireThumbnail ?? false,
    requireProvenance: overrides.requireProvenance ?? true,
    requireIntendedUse: overrides.requireIntendedUse ?? false,
    requireReadableMaterials: overrides.requireReadableMaterials ?? true,
    maxTextureDimension: overrides.maxTextureDimension ?? 8192,
    orientation: {
      upAxis: "y",
      forwardAxis: ["z", "-z", "x", "-x"],
      pivot: ["feet", "grounded", "center"],
      minUnitScale: 0.000001,
      maxUnitScale: 1_000_000,
      ...overrides.orientation
    },
    animation: {
      requireNonEmptyClips: role === "hero-character",
      minimumDuration: 1 / 30,
      ...overrides.animation
    }
  };

  const boundsByRole: Record<GamePrimaryAssetRole, GameAssetBoundsPolicy> = {
    "hero-character": {
      minWidth: 0.1,
      minHeight: 0.4,
      minDepth: 0.05,
      maxDimension: 25,
      maxOriginOffset: 12,
      requireGroundedPivot: false
    },
    "hero-vehicle": {
      minWidth: 0.25,
      minHeight: 0.12,
      minDepth: 0.25,
      maxDimension: 750,
      maxOriginOffset: 300,
      requireGroundedPivot: false
    },
    "race-track": {
      minWidth: 2,
      minDepth: 2,
      maxDimension: 250_000,
      maxOriginOffset: 150_000,
      requireGroundedPivot: false
    },
    "platformer-stage": {
      minWidth: 2,
      minHeight: 0.2,
      minDepth: 0.4,
      maxDimension: 5_000,
      maxOriginOffset: 2_500,
      requireGroundedPivot: false
    },
    "playable-world": {
      minWidth: 2,
      minHeight: 0.2,
      minDepth: 1,
      maxDimension: 250_000,
      maxOriginOffset: 150_000,
      requireGroundedPivot: false
    },
    "particle-emitter": {
      minWidth: 0.05,
      minHeight: 0.05,
      minDepth: 0.05,
      maxDimension: 250,
      maxOriginOffset: 120,
      requireGroundedPivot: false
    }
  };

  return {
    ...base,
    bounds: {
      ...boundsByRole[role],
      ...overrides.bounds
    }
  };
}

/**
 * Validates a manifest with the policy of `createPrimaryGameAssetValidationPolicy(role, policy)` and puts a passing
 * `"primary-asset.role"` check first in the report, so the report records which role it was judged for.
 *
 * @example
 * import { defineModelAssets } from "@aura3d/engine";
 * import { createGameAssetReadinessManifest, validatePrimaryGameAsset } from "@aura3d/engine/devtools";
 *
 * const assets = defineModelAssets({
 *   kart: { url: "/models/kart.glb", sha256: "3c".repeat(32), bounds: [1.2, 0.8, 2.1], sizeBytes: 2_100_000, license: "CC0-1.0" }
 * });
 * const manifest = createGameAssetReadinessManifest(assets.refs.kart, { materials: ["Paint"] });
 * const report = validatePrimaryGameAsset(manifest, "hero-vehicle");
 * console.log(report.ready, report.checks[0]?.id); // true "primary-asset.role"
 */
export function validatePrimaryGameAsset<TAsset extends AuraAssetRef<"model">>(
  manifest: GameAssetReadinessManifest<TAsset>,
  role: GamePrimaryAssetRole,
  policy: GameAssetValidationPolicy = {}
): GameAssetValidationReport<TAsset> {
  const base = validateGameAssetReadiness(manifest, createPrimaryGameAssetValidationPolicy(role, policy));
  const roleCheck: GameAssetValidationCheck = {
    id: "primary-asset.role",
    status: "pass",
    assetId: manifest.asset.id,
    message: `Asset validated for primary game role "${role}".`,
    metrics: { role }
  };
  return {
    ...base,
    checks: [roleCheck, ...base.checks],
    summary: {
      ...base.summary,
      checks: base.summary.checks + 1
    }
  };
}

/**
 * Validates a manifest with the Quaternius fighter policy (optionally adjusted by `policy`) and adds a
 * `"quaternius.source-family"` check that fails unless the provenance title, creator, source name, source URL,
 * attribution or notes mention "Quaternius".
 *
 * @example
 * import { defineModelAssets } from "@aura3d/engine";
 * import { createGameAssetReadinessManifest, validateQuaterniusGameReadyFighterAsset } from "@aura3d/engine/devtools";
 *
 * const assets = defineModelAssets({
 *   fighter: { url: "/models/fighter.glb", sha256: "5e".repeat(32), bounds: [0.9, 1.8, 0.5], sizeBytes: 3_400_000 }
 * });
 * const manifest = createGameAssetReadinessManifest(assets.refs.fighter, {
 *   provenance: { sourceName: "Quaternius", license: "CC0-1.0", approvalStatus: "approved" },
 *   animations: [{ name: "Idle", role: "idle", duration: 2.4 }]
 * });
 * const report = validateQuaterniusGameReadyFighterAsset(manifest);
 * console.log(report.ready); // false: most required fighting clips are not declared
 * console.log(report.issues.filter((issue) => issue.severity === "error").map((issue) => issue.code));
 */
export function validateQuaterniusGameReadyFighterAsset<TAsset extends AuraAssetRef<"model">>(
  manifest: GameAssetReadinessManifest<TAsset>,
  policy: GameAssetValidationPolicy = {}
): GameAssetValidationReport<TAsset> {
  const base = validateGameAssetReadiness(manifest, createQuaterniusGameReadyFighterValidationPolicy(policy));
  const quaterniusCheck = checkQuaterniusProvenance(manifest);
  const checks = [...base.checks, quaterniusCheck];
  const issues = [...base.issues];
  if (quaterniusCheck.status === "fail") {
    issues.push(createGameAssetValidationIssue("error", quaterniusCheck.id, quaterniusCheck.message, { assetId: quaterniusCheck.assetId }));
  } else if (quaterniusCheck.status === "warn" || quaterniusCheck.status === "missing") {
    issues.push(createGameAssetValidationIssue("warning", quaterniusCheck.id, quaterniusCheck.message, { assetId: quaterniusCheck.assetId }));
  }

  const errors = issues.filter((issue) => issue.severity === "error").length;
  const warnings = issues.filter((issue) => issue.severity === "warning").length;
  return {
    ...base,
    ready: errors === 0,
    summary: {
      ...base.summary,
      status: errors > 0 ? "fail" : warnings > 0 ? "warn" : "pass",
      checks: checks.length,
      errors,
      warnings
    },
    checks,
    issues
  };
}

/**
 * Runs only the bounds checks of a manifest and returns them: width, height and depth against the policy range, and,
 * when the policy sets them, largest dimension, horizontal origin offset and grounded pivot. Without bounds it
 * returns one `"bounds"` check that is `"missing"`, or `"fail"` when `required` is true.
 *
 * @example
 * import { defineModelAssets } from "@aura3d/engine";
 * import { createGameAssetReadinessManifest, evaluateGameAssetBounds } from "@aura3d/engine/devtools";
 *
 * const assets = defineModelAssets({
 *   fighter: { url: "/models/fighter.glb", sha256: "5e".repeat(32), bounds: [0.9, 1.8, 0.5] }
 * });
 * const manifest = createGameAssetReadinessManifest(assets.refs.fighter);
 * const checks = evaluateGameAssetBounds(manifest, { minHeight: 1.5, maxHeight: 2.2, requireGroundedPivot: true }, true);
 * for (const check of checks) console.log(check.id, check.status, check.message);
 */
export function evaluateGameAssetBounds(
  manifest: GameAssetReadinessManifest,
  policy: GameAssetBoundsPolicy = {},
  required = false
): readonly GameAssetValidationCheck[] {
  const bounds = manifest.bounds;
  if (!bounds) {
    return [
      {
        id: "bounds",
        status: required ? "fail" : "missing",
        assetId: manifest.asset.id,
        message: required
          ? "Asset bounds are required for game readiness."
          : "Asset bounds are missing; scale, pivot, and camera framing cannot be proven."
      }
    ];
  }
  const checks: GameAssetValidationCheck[] = [];
  const [width, height, depth] = bounds.size;
  const maxDimension = Math.max(width, height, depth);
  const originOffset = Math.hypot(bounds.center[0], bounds.center[2]);
  const groundTolerance = policy.groundTolerance ?? 0.08;
  const minY = bounds.min?.[1];

  checks.push(rangeCheck("bounds.width", width, policy.minWidth, policy.maxWidth, manifest.asset.id, "width"));
  checks.push(rangeCheck("bounds.height", height, policy.minHeight, policy.maxHeight, manifest.asset.id, "height"));
  checks.push(rangeCheck("bounds.depth", depth, policy.minDepth, policy.maxDepth, manifest.asset.id, "depth"));
  if (policy.maxDimension !== undefined) {
    checks.push(
      maxCheck("bounds.max-dimension", maxDimension, policy.maxDimension, manifest.asset.id, "largest asset dimension")
    );
  }
  if (policy.maxOriginOffset !== undefined) {
    checks.push(maxCheck("bounds.origin-offset", originOffset, policy.maxOriginOffset, manifest.asset.id, "horizontal origin offset"));
  }
  if (policy.requireGroundedPivot) {
    checks.push({
      id: "bounds.grounded-pivot",
      status: minY === undefined ? "missing" : Math.abs(minY) <= groundTolerance ? "pass" : "fail",
      assetId: manifest.asset.id,
      message:
        minY === undefined
          ? "Bounds min.y is missing, so grounded pivot cannot be proven."
          : Math.abs(minY) <= groundTolerance
            ? "Asset pivot is close to the ground plane."
            : `Asset appears offset from the ground plane by ${round(minY)}m.`,
      metrics: minY === undefined ? undefined : { minY: round(minY), tolerance: groundTolerance }
    });
  }
  return checks;
}

/**
 * Runs only the orientation checks of a manifest and returns them: up axis (default `"y"`), forward axis (default
 * `"z"` or `"-z"`), and, when the manifest declares them, pivot kind and unit scale. Without an orientation it
 * returns one `"orientation"` check that is `"missing"`, or `"fail"` when `required` is true.
 *
 * @example
 * import { defineModelAssets } from "@aura3d/engine";
 * import { createGameAssetReadinessManifest, evaluateGameAssetOrientation } from "@aura3d/engine/devtools";
 *
 * const assets = defineModelAssets({ fighter: { url: "/models/fighter.glb", sha256: "5e".repeat(32) } });
 * const manifest = createGameAssetReadinessManifest(assets.refs.fighter, {
 *   orientation: { upAxis: "z", forwardAxis: "x", unitScale: 0.01 }
 * });
 * for (const check of evaluateGameAssetOrientation(manifest)) console.log(check.id, check.status);
 * // orientation.up-axis fail, orientation.forward-axis fail, orientation.unit-scale pass
 */
export function evaluateGameAssetOrientation(
  manifest: GameAssetReadinessManifest,
  policy: GameAssetOrientationPolicy = {},
  required = false
): readonly GameAssetValidationCheck[] {
  const orientation = manifest.orientation;
  if (!orientation) {
    return [
      {
        id: "orientation",
        status: required ? "fail" : "missing",
        assetId: manifest.asset.id,
        message: required
          ? "Asset orientation is required for game readiness."
          : "Asset orientation is missing; facing direction and up axis cannot be proven."
      }
    ];
  }

  const checks: GameAssetValidationCheck[] = [];
  const expectedUp = policy.upAxis ?? "y";
  const expectedForward = toAxisList(policy.forwardAxis ?? ["z", "-z"]);
  const expectedPivots = toPivotList(policy.pivot ?? ["feet", "grounded", "center"]);
  checks.push({
    id: "orientation.up-axis",
    status: orientation.upAxis === expectedUp ? "pass" : "fail",
    assetId: manifest.asset.id,
    message:
      orientation.upAxis === expectedUp
        ? `Asset up axis is ${expectedUp}.`
        : `Asset up axis is ${orientation.upAxis}; expected ${expectedUp}.`
  });
  checks.push({
    id: "orientation.forward-axis",
    status: expectedForward.includes(orientation.forwardAxis) ? "pass" : "fail",
    assetId: manifest.asset.id,
    message: expectedForward.includes(orientation.forwardAxis)
      ? `Asset forward axis is ${orientation.forwardAxis}.`
      : `Asset forward axis is ${orientation.forwardAxis}; expected one of ${expectedForward.join(", ")}.`
  });
  if (orientation.pivot) {
    checks.push({
      id: "orientation.pivot",
      status: expectedPivots.includes(orientation.pivot) ? "pass" : "fail",
      assetId: manifest.asset.id,
      message: expectedPivots.includes(orientation.pivot)
        ? `Asset pivot is ${orientation.pivot}.`
        : `Asset pivot is ${orientation.pivot}; expected one of ${expectedPivots.join(", ")}.`
    });
  }
  if (orientation.unitScale !== undefined) {
    const minScale = policy.minUnitScale ?? 0.001;
    const maxScale = policy.maxUnitScale ?? 1000;
    checks.push(rangeCheck("orientation.unit-scale", orientation.unitScale, minScale, maxScale, manifest.asset.id, "unit scale"));
  }
  return checks;
}

/**
 * Runs only the animation checks of a manifest and returns them: that clips exist, that each declared clip is longer
 * than 0 and at least `minimumDuration` (default 1/30 s), and that each required clip is present with its minimum
 * duration and events. A required role matches a clip with that `role` or a clip whose name contains the role text.
 *
 * @example
 * import { defineModelAssets } from "@aura3d/engine";
 * import { createGameAssetReadinessManifest, evaluateGameAssetAnimationClips } from "@aura3d/engine/devtools";
 *
 * const assets = defineModelAssets({ fighter: { url: "/models/fighter.glb", sha256: "5e".repeat(32) } });
 * const manifest = createGameAssetReadinessManifest(assets.refs.fighter, {
 *   animations: [
 *     { name: "Idle", role: "idle", duration: 2.4 },
 *     { name: "Punch", role: "light", duration: 0.5, events: [{ name: "hit", time: 0.2 }] }
 *   ]
 * });
 * const checks = evaluateGameAssetAnimationClips(manifest, {
 *   requiredClips: ["idle", { role: "light", minimumDuration: 0.3, requireEvents: ["hit"] }, "Victory"]
 * });
 * console.log(checks.filter((check) => check.status === "fail").map((check) => check.id)); // ["animation.required.Victory"]
 */
export function evaluateGameAssetAnimationClips(
  manifest: GameAssetReadinessManifest,
  policy: GameAssetAnimationPolicy = {}
): readonly GameAssetValidationCheck[] {
  const clips = manifest.animations ?? [];
  const checks: GameAssetValidationCheck[] = [];
  const minimumDuration = policy.minimumDuration ?? 1 / 30;
  const requireNonEmpty = policy.requireNonEmptyClips ?? true;

  if (requireNonEmpty) {
    checks.push({
      id: "animation.clips-present",
      status: clips.length > 0 ? "pass" : "missing",
      assetId: manifest.asset.id,
      message: clips.length > 0 ? `Asset declares ${clips.length} animation clips.` : "Asset declares no animation clips."
    });
  }

  for (const clip of clips) {
    const duration = clip.duration ?? 0;
    checks.push({
      id: `animation.clip.${clip.name}.duration`,
      status: duration > 0 && duration >= minimumDuration ? "pass" : "fail",
      assetId: manifest.asset.id,
      message:
        duration > 0 && duration >= minimumDuration
          ? `Animation clip "${clip.name}" has duration ${round(duration)}s.`
          : `Animation clip "${clip.name}" is empty or shorter than ${round(minimumDuration)}s.`,
      metrics: { duration: round(duration), minimumDuration: round(minimumDuration) }
    });
  }

  for (const requirement of policy.requiredClips ?? []) {
    const required = normalizeClipRequirement(requirement);
    const clip = findClip(clips, required);
    const label = required.role ?? required.name ?? "clip";
    if (!clip) {
      checks.push({
        id: `animation.required.${label}`,
        status: "fail",
        assetId: manifest.asset.id,
        message: `Missing required animation clip "${label}".`
      });
      continue;
    }
    checks.push({
      id: `animation.required.${label}`,
      status: "pass",
      assetId: manifest.asset.id,
      message: `Required animation clip "${label}" is present as "${clip.name}".`
    });
    if (required.minimumDuration !== undefined) {
      const duration = clip.duration ?? 0;
      checks.push({
        id: `animation.required.${label}.duration`,
        status: duration >= required.minimumDuration ? "pass" : "fail",
        assetId: manifest.asset.id,
        message:
          duration >= required.minimumDuration
            ? `Required clip "${label}" meets duration policy.`
            : `Required clip "${label}" is ${round(duration)}s; expected at least ${round(required.minimumDuration)}s.`
      });
    }
    for (const eventName of required.requireEvents ?? []) {
      const hasEvent = Boolean(clip.events?.some((event) => event.name === eventName));
      checks.push({
        id: `animation.required.${label}.event.${eventName}`,
        status: hasEvent ? "pass" : "fail",
        assetId: manifest.asset.id,
        message: hasEvent
          ? `Required clip "${label}" has event "${eventName}".`
          : `Required clip "${label}" is missing event "${eventName}".`
      });
    }
  }

  return checks;
}

/**
 * Builds a validation issue object from a severity, a code and a message, plus optional `assetId`, `path` and `hint`.
 * Use it to add your own findings to the issue list of a report.
 *
 * @example
 * import { createGameAssetValidationIssue } from "@aura3d/engine/devtools";
 *
 * const issue = createGameAssetValidationIssue("error", "asset.too-large", "Fighter GLB is 80 MB.", {
 *   assetId: "fighter",
 *   hint: "Compress the textures to KTX2 and export again."
 * });
 * console.log(`${issue.severity} ${issue.code}: ${issue.message} (${issue.hint})`);
 */
export function createGameAssetValidationIssue(
  severity: GameAssetValidationSeverity,
  code: string,
  message: string,
  details: Omit<GameAssetValidationIssue, "severity" | "code" | "message"> = {}
): GameAssetValidationIssue {
  return {
    severity,
    code,
    message,
    ...details
  };
}

/**
 * Type guard: true when the value is a typed model asset ref, that is an object with `kind: "aura-asset-ref"`, `type:
 * "model"` and a non-empty `id`. A URL string or a plain `{ url }` object is not one.
 *
 * @example
 * import { defineModelAssets } from "@aura3d/engine";
 * import { isAuraGameModelAssetRef } from "@aura3d/engine/devtools";
 *
 * const assets = defineModelAssets({ crate: { url: "/models/crate.glb", sha256: "1a".repeat(32) } });
 * const candidates: unknown[] = [assets.refs.crate, "/models/crate.glb", { url: "/models/crate.glb" }];
 * const refs = candidates.filter(isAuraGameModelAssetRef);
 * console.log(refs.map((ref) => ref.id)); // ["crate"]
 */
export function isAuraGameModelAssetRef(value: unknown): value is AuraAssetRef<"model"> {
  const candidate = value as Partial<AuraAssetRef<"model">> | null;
  return Boolean(candidate && candidate.kind === "aura-asset-ref" && candidate.type === "model" && candidate.id);
}

/**
 * Turns a `[width, height, depth]` size in metres into full bounds for a box standing on the ground and centred on
 * the origin: `min[1]` is 0, the centre is at half the height, and `radius` is half the box diagonal. A non-finite
 * component counts as 0. `source` defaults to `"manual"`.
 *
 * @example
 * import { gameAssetBoundsFromSize } from "@aura3d/engine/devtools";
 *
 * const bounds = gameAssetBoundsFromSize([0.8, 1.8, 0.6], "inspector");
 * console.log(bounds.center, bounds.min, bounds.max); // [0, 0.9, 0] [-0.4, 0, -0.3] [0.4, 1.8, 0.3]
 */
export function gameAssetBoundsFromSize(size: AuraVec3, source: GameAssetBoundsSource = "manual"): GameAssetBounds {
  return normalizeGameAssetBounds(size, source) ?? {
    center: [0, 0, 0],
    size: [0, 0, 0],
    min: [0, 0, 0],
    max: [0, 0, 0],
    radius: 0,
    source
  };
}

function checkTypedAsset(manifest: GameAssetReadinessManifest): GameAssetValidationCheck {
  const asset = manifest.asset;
  const valid = isAuraGameModelAssetRef(asset);
  return {
    id: "asset.typed-ref",
    status: valid ? "pass" : "fail",
    assetId: asset.id,
    message: valid
      ? `Asset "${asset.id}" is a typed Aura model asset reference.`
      : "Asset must be a typed Aura model asset reference, for example model(assets.fighter)."
  };
}

function checkModelFormat(manifest: GameAssetReadinessManifest): GameAssetValidationCheck {
  const format = normalizeModelFormat(manifest.file.format);
  const supported = format === "glb" || format === "gltf";
  return {
    id: "asset.format",
    status: supported ? "pass" : "fail",
    assetId: manifest.asset.id,
    message: supported
      ? `Asset format "${format}" is supported.`
      : `Asset format "${manifest.file.format}" is not supported for game readiness; export GLB or glTF.`
  };
}

function checkFileSize(manifest: GameAssetReadinessManifest, policy: GameAssetValidationPolicy): GameAssetValidationCheck {
  const sizeBytes = manifest.file.sizeBytes;
  if (sizeBytes === undefined) {
    return {
      id: "asset.file-size",
      status: policy.requireFileSize ? "fail" : "missing",
      assetId: manifest.asset.id,
      message: policy.requireFileSize
        ? "Asset file size is required."
        : "Asset file size is missing; download budget cannot be proven."
    };
  }
  const maxFileSizeBytes = policy.maxFileSizeBytes;
  if (maxFileSizeBytes === undefined) {
    return {
      id: "asset.file-size",
      status: "pass",
      assetId: manifest.asset.id,
      message: `Asset file size is ${sizeBytes} bytes.`,
      metrics: { sizeBytes }
    };
  }
  return {
    id: "asset.file-size",
    status: sizeBytes <= maxFileSizeBytes ? "pass" : "fail",
    assetId: manifest.asset.id,
    message:
      sizeBytes <= maxFileSizeBytes
        ? `Asset file size is within budget (${sizeBytes}/${maxFileSizeBytes} bytes).`
        : `Asset file size exceeds budget (${sizeBytes}/${maxFileSizeBytes} bytes).`,
    metrics: { sizeBytes, maxFileSizeBytes }
  };
}

function checkSkeleton(manifest: GameAssetReadinessManifest, required = false): GameAssetValidationCheck {
  const skeleton = manifest.skeleton;
  if (!skeleton) {
    return {
      id: "skeleton",
      status: required ? "fail" : "missing",
      assetId: manifest.asset.id,
      message: required ? "Skeleton readiness is required." : "Skeleton readiness is not declared."
    };
  }
  const missingRequiredBones = skeleton.missingRequiredBones ?? [];
  return {
    id: "skeleton",
    status: skeleton.present && missingRequiredBones.length === 0 ? "pass" : "fail",
    assetId: manifest.asset.id,
    message:
      skeleton.present && missingRequiredBones.length === 0
        ? `Skeleton is present${skeleton.joints ? ` with ${skeleton.joints} joints` : ""}.`
        : `Skeleton is not ready${missingRequiredBones.length ? `; missing ${missingRequiredBones.join(", ")}` : ""}.`
  };
}

function checkMaterials(manifest: GameAssetReadinessManifest, requireReadable = false): GameAssetValidationCheck {
  const materials = manifest.materials ?? [];
  if (materials.length === 0) {
    return {
      id: "materials",
      status: requireReadable ? "fail" : "missing",
      assetId: manifest.asset.id,
      message: requireReadable ? "Material summary is required." : "Material summary is missing."
    };
  }
  const invisible = materials.filter((material) => material.visible === false || material.opacity === 0);
  const unreadable = materials.filter((material) => material.readable === false);
  return {
    id: "materials",
    status: invisible.length === 0 && unreadable.length === 0 ? "pass" : "fail",
    assetId: manifest.asset.id,
    message:
      invisible.length === 0 && unreadable.length === 0
        ? `Asset declares ${materials.length} readable materials.`
        : `Asset has material issues: ${[...invisible.map((material) => `${material.name} invisible`), ...unreadable.map((material) => `${material.name} unreadable`)].join(", ")}.`
  };
}

function checkTextures(
  manifest: GameAssetReadinessManifest,
  maxTextureDimension: number | undefined
): readonly GameAssetValidationCheck[] {
  const textures = manifest.textures ?? [];
  if (textures.length === 0) {
    return [
      {
        id: "textures",
        status: "missing",
        assetId: manifest.asset.id,
        message: "Texture summary is missing."
      }
    ];
  }
  const checks: GameAssetValidationCheck[] = [
    {
      id: "textures",
      status: "pass",
      assetId: manifest.asset.id,
      message: `Asset declares ${textures.length} textures.`
    }
  ];
  if (maxTextureDimension !== undefined) {
    for (const texture of textures) {
      const width = texture.width ?? 0;
      const height = texture.height ?? 0;
      const dimension = Math.max(width, height);
      checks.push({
        id: `textures.${texture.name}.dimension`,
        status: dimension === 0 ? "missing" : dimension <= maxTextureDimension ? "pass" : "fail",
        assetId: manifest.asset.id,
        message:
          dimension === 0
            ? `Texture "${texture.name}" dimensions are missing.`
            : dimension <= maxTextureDimension
              ? `Texture "${texture.name}" is within dimension budget.`
              : `Texture "${texture.name}" exceeds ${maxTextureDimension}px.`
      });
    }
  }
  return checks;
}

function checkThumbnail(manifest: GameAssetReadinessManifest, required = false): GameAssetValidationCheck {
  const thumbnail = manifest.thumbnail;
  return {
    id: "thumbnail",
    status: thumbnail?.url || thumbnail?.path ? "pass" : required ? "fail" : "missing",
    assetId: manifest.asset.id,
    message:
      thumbnail?.url || thumbnail?.path
        ? "Asset thumbnail is declared."
        : required
          ? "Asset thumbnail is required."
          : "Asset thumbnail is missing."
  };
}

function checkProvenance(manifest: GameAssetReadinessManifest, required = false): GameAssetValidationCheck {
  const provenance = manifest.provenance;
  const hasLicense = Boolean(provenance?.license || provenance?.licenseUrl);
  const approved = provenance?.approvalStatus === "approved";
  const ready = Boolean(provenance && hasLicense && provenance.commercialUse !== false && provenance.approvalStatus !== "rejected");
  return {
    id: "provenance",
    status: ready ? (approved ? "pass" : "warn") : required ? "fail" : "missing",
    assetId: manifest.asset.id,
    message: ready
      ? approved
        ? "Asset provenance is approved."
        : "Asset provenance is present but not marked approved."
      : required
        ? "Asset provenance, license, and commercial-use status are required."
        : "Asset provenance lacks required fields."
  };
}

function checkIntendedUse(manifest: GameAssetReadinessManifest, required = false): GameAssetValidationCheck {
  const intendedUse = manifest.intendedUse;
  return {
    id: "intended-use",
    status: intendedUse ? "pass" : required ? "fail" : "missing",
    assetId: manifest.asset.id,
    message: intendedUse ? `Asset intended use is "${intendedUse.kind}".` : "Asset intended route/game usage is missing."
  };
}

function checkQuaterniusProvenance(manifest: GameAssetReadinessManifest): GameAssetValidationCheck {
  const provenance = manifest.provenance;
  const source = [
    provenance?.title,
    provenance?.creator,
    provenance?.sourceName,
    provenance?.sourceUrl,
    provenance?.attribution,
    ...(provenance?.notes ?? [])
  ]
    .filter((value): value is string => typeof value === "string")
    .join(" ");
  const quaternius = /quaternius/i.test(source);
  return {
    id: "quaternius.source-family",
    status: quaternius ? "pass" : "fail",
    assetId: manifest.asset.id,
    message: quaternius
      ? "Asset provenance identifies a Quaternius-derived source."
      : "Quaternius-derived fighter validation requires provenance that identifies Quaternius as the source family."
  };
}

function pushCheck(
  check: GameAssetValidationCheck,
  checks: GameAssetValidationCheck[],
  issues: GameAssetValidationIssue[]
): void {
  checks.push(check);
  if (check.status === "fail") {
    issues.push(createGameAssetValidationIssue("error", check.id, check.message, { assetId: check.assetId }));
  }
  if (check.status === "warn" || check.status === "missing") {
    issues.push(createGameAssetValidationIssue("warning", check.id, check.message, { assetId: check.assetId }));
  }
}

function normalizeGameAssetBounds(
  bounds: GameAssetBounds | AuraVec3 | undefined,
  source: GameAssetBoundsSource
): GameAssetBounds | undefined {
  if (!bounds) return undefined;
  if (Array.isArray(bounds)) {
    const size: AuraVec3 = [safeNumber(bounds[0]), safeNumber(bounds[1]), safeNumber(bounds[2])];
    const center: AuraVec3 = [0, size[1] / 2, 0];
    const half: AuraVec3 = [size[0] / 2, size[1] / 2, size[2] / 2];
    return {
      center,
      size,
      min: [-half[0], 0, -half[2]],
      max: [half[0], size[1], half[2]],
      radius: Math.hypot(half[0], half[1], half[2]),
      source
    };
  }
  return bounds as GameAssetBounds;
}

function provenanceFromAsset(asset: AuraAssetRef<"model">): GameAssetProvenance | undefined {
  if (!asset.metadata?.license && !asset.hash) return undefined;
  return {
    license: asset.metadata?.license,
    fileHash: asset.hash,
    approvalStatus: asset.optional ? "needs-review" : "draft"
  };
}

function normalizeAnimationClips(
  clips: readonly (GameAssetAnimationClipReadiness | string)[] | undefined
): readonly GameAssetAnimationClipReadiness[] | undefined {
  if (!clips) return undefined;
  return clips.map((clip) => (typeof clip === "string" ? { name: clip } : clip));
}

function normalizeMaterials(
  materials: readonly (GameAssetMaterialReadiness | string)[] | undefined
): readonly GameAssetMaterialReadiness[] | undefined {
  if (!materials) return undefined;
  return materials.map((material) => (typeof material === "string" ? { name: material, visible: true, readable: true } : material));
}

function normalizeTextures(
  textures: readonly (GameAssetTextureReadiness | string)[] | undefined
): readonly GameAssetTextureReadiness[] | undefined {
  if (!textures) return undefined;
  return textures.map((texture) => (typeof texture === "string" ? { name: texture } : texture));
}

function normalizeModelFormat(format: string): string {
  const normalized = format.toLowerCase().replace(/^\./, "");
  if (normalized.includes("gltf-binary")) return "glb";
  if (normalized.includes("gltf+json")) return "gltf";
  return normalized;
}

function rangeCheck(
  id: string,
  value: number,
  min: number | undefined,
  max: number | undefined,
  assetId: string,
  label: string
): GameAssetValidationCheck {
  const aboveMin = min === undefined || value >= min;
  const belowMax = max === undefined || value <= max;
  return {
    id,
    status: aboveMin && belowMax ? "pass" : "fail",
    assetId,
    message:
      aboveMin && belowMax
        ? `Asset ${label} is ${round(value)}m.`
        : `Asset ${label} is ${round(value)}m; expected ${min ?? "-inf"} to ${max ?? "+inf"}m.`,
    metrics: { value: round(value), ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) }
  };
}

function maxCheck(id: string, value: number, max: number, assetId: string, label: string): GameAssetValidationCheck {
  return {
    id,
    status: value <= max ? "pass" : "fail",
    assetId,
    message: value <= max ? `Asset ${label} is within budget.` : `Asset ${label} is ${round(value)}; expected at most ${max}.`,
    metrics: { value: round(value), max }
  };
}

function normalizeClipRequirement(requirement: GameAssetAnimationRole | string | GameAssetClipRequirement): GameAssetClipRequirement {
  if (typeof requirement !== "string") return requirement;
  return isAnimationRole(requirement) ? { role: requirement } : { name: requirement };
}

function findClip(
  clips: readonly GameAssetAnimationClipReadiness[],
  requirement: GameAssetClipRequirement
): GameAssetAnimationClipReadiness | undefined {
  const requiredRole = requirement.role;
  const requiredName = requirement.name?.toLowerCase();
  return clips.find((clip) => {
    if (requiredRole && clip.role === requiredRole) return true;
    if (requiredName && clip.name.toLowerCase() === requiredName) return true;
    if (requiredRole && clip.name.toLowerCase().includes(requiredRole)) return true;
    return false;
  });
}

function isAnimationRole(value: string): value is GameAssetAnimationRole {
  return [
    "idle",
    "walk",
    "walk-forward",
    "walk-back",
    "run",
    "jump",
    "land",
    "dash",
    "guard",
    "light",
    "heavy",
    "special",
    "super",
    "hit",
    "stun",
    "knockdown",
    "win",
    "lose",
    "speak",
    "emote"
  ].includes(value);
}

function toAxisList(axis: GameAssetAxis | readonly GameAssetAxis[]): readonly GameAssetAxis[] {
  return Array.isArray(axis) ? [...axis] : [axis as GameAssetAxis];
}

function toPivotList(
  pivot: NonNullable<GameAssetOrientation["pivot"]> | readonly NonNullable<GameAssetOrientation["pivot"]>[]
): readonly NonNullable<GameAssetOrientation["pivot"]>[] {
  return Array.isArray(pivot) ? [...pivot] : [pivot as NonNullable<GameAssetOrientation["pivot"]>];
}

function safeNumber(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function round(value: number): number {
  return Number(value.toFixed(4));
}

/**
 * The game asset validation functions grouped under one name. `createManifest` describes a typed model asset,
 * `validate` checks it against a policy, and the `validate*` and `create*Policy` members apply the stricter rules for
 * a game's main asset or a Quaternius-derived fighter. Every member is the same function as the matching top-level
 * export.
 */
export const gameAssetValidation = {
  /** The contract version string, `"aura-game-asset-validation/1.0.5"`. */
  contractVersion: gameAssetValidationContractVersion,
  /**
   * Returns a hand-written manifest unchanged, typed as `GameAssetReadinessManifest` with its literal types kept
   * (`defineGameAssetReadinessManifest`). Nothing is validated at run time.
   *
   * @example
   * import { defineModelAssets } from "@aura3d/engine";
   * import { gameAssetValidation } from "@aura3d/engine/devtools";
   *
   * const assets = defineModelAssets({ crate: { url: "/models/crate.glb", sha256: "1a".repeat(32) } });
   * const manifest = gameAssetValidation.defineManifest({
   *   kind: "aura-game-asset-readiness-manifest",
   *   contractId: gameAssetValidation.contractVersion,
   *   asset: assets.refs.crate,
   *   file: { url: "/models/crate.glb", format: "glb", sizeBytes: 182_000 },
   *   bounds: gameAssetValidation.boundsFromSize([1, 1, 1])
   * });
   * console.log(manifest.bounds.min); // [-0.5, 0, -0.5]
   */
  defineManifest: defineGameAssetReadinessManifest,
  /**
   * Builds a readiness manifest from a typed model asset ref and optional extra data
   * (`createGameAssetReadinessManifest`). It reads only what the ref carries and does not load the file.
   *
   * @example
   * import { defineModelAssets } from "@aura3d/engine";
   * import { gameAssetValidation } from "@aura3d/engine/devtools";
   *
   * const assets = defineModelAssets({
   *   kart: { url: "/models/kart.glb", sha256: "3c".repeat(32), bounds: [1.2, 0.8, 2.1], sizeBytes: 2_100_000, license: "CC0-1.0" }
   * });
   * const manifest = gameAssetValidation.createManifest(assets.refs.kart, {
   *   materials: ["Paint", "Tyres"],
   *   intendedUse: { kind: "prop", routes: ["/games/drift-kart"] }
   * });
   * console.log(manifest.file.format, manifest.materials?.length); // "glb" 2
   */
  createManifest: createGameAssetReadinessManifest,
  /**
   * Runs every readiness check on a manifest and returns the report (`validateGameAssetReadiness`). With no policy,
   * undeclared data only warns; `report.ready` is true when no check failed.
   *
   * @example
   * import { defineModelAssets } from "@aura3d/engine";
   * import { gameAssetValidation } from "@aura3d/engine/devtools";
   *
   * const assets = defineModelAssets({
   *   kart: { url: "/models/kart.glb", sha256: "3c".repeat(32), bounds: [1.2, 0.8, 2.1], sizeBytes: 2_100_000, license: "CC0-1.0" }
   * });
   * const manifest = gameAssetValidation.createManifest(assets.refs.kart, { materials: ["Paint"] });
   * const report = gameAssetValidation.validate(manifest);
   * console.log(report.ready, report.summary.status, report.summary.warnings); // true "warn" 7
   */
  validate: validateGameAssetReadiness,
  /** The readable description of the Quaternius fighter contract (`quaterniusGameReadyFighterValidationContract`). */
  quaterniusGameReadyFighter: quaterniusGameReadyFighterValidationContract,
  /**
   * Returns the validation policy for a game's main asset in a given role, with optional overrides
   * (`createPrimaryGameAssetValidationPolicy`).
   *
   * @example
   * import { defineModelAssets } from "@aura3d/engine";
   * import { gameAssetValidation } from "@aura3d/engine/devtools";
   *
   * const assets = defineModelAssets({
   *   track: { url: "/models/track.glb", sha256: "7d".repeat(32), bounds: [120, 6, 90], sizeBytes: 14_000_000, license: "CC-BY-4.0" }
   * });
   * const policy = gameAssetValidation.createPrimaryGameAssetPolicy("race-track", { maxFileSizeBytes: 30 * 1024 * 1024 });
   * const manifest = gameAssetValidation.createManifest(assets.refs.track, { materials: ["Asphalt"] });
   * console.log(gameAssetValidation.validate(manifest, policy).ready);
   */
  createPrimaryGameAssetPolicy: createPrimaryGameAssetValidationPolicy,
  /**
   * Validates a manifest with the policy of its primary role and records the role as the first check of the report.
   *
   * @example
   * import { defineModelAssets } from "@aura3d/engine";
   * import { gameAssetValidation } from "@aura3d/engine/devtools";
   *
   * const assets = defineModelAssets({
   *   kart: { url: "/models/kart.glb", sha256: "3c".repeat(32), bounds: [1.2, 0.8, 2.1], sizeBytes: 2_100_000, license: "CC0-1.0" }
   * });
   * const manifest = gameAssetValidation.createManifest(assets.refs.kart, { materials: ["Paint"] });
   * const report = gameAssetValidation.validatePrimaryGameAsset(manifest, "hero-vehicle");
   * if (!report.ready) console.error(report.issues.filter((issue) => issue.severity === "error"));
   */
  validatePrimaryGameAsset,
  /**
   * Returns the strict policy for a Quaternius-derived fighter, with optional overrides
   * (`createQuaterniusGameReadyFighterValidationPolicy`).
   *
   * @example
   * import { gameAssetValidation } from "@aura3d/engine/devtools";
   *
   * const policy = gameAssetValidation.createQuaterniusGameReadyFighterPolicy({ requireThumbnail: false });
   * console.log(policy.requireSkeleton, policy.bounds?.maxHeight, policy.requireThumbnail); // true 4 false
   */
  createQuaterniusGameReadyFighterPolicy: createQuaterniusGameReadyFighterValidationPolicy,
  /**
   * Validates a manifest with the Quaternius fighter policy and adds a check that the provenance names Quaternius
   * (`validateQuaterniusGameReadyFighterAsset`).
   *
   * @example
   * import { defineModelAssets } from "@aura3d/engine";
   * import { gameAssetValidation } from "@aura3d/engine/devtools";
   *
   * const assets = defineModelAssets({ fighter: { url: "/models/fighter.glb", sha256: "5e".repeat(32), bounds: [0.9, 1.8, 0.5] } });
   * const manifest = gameAssetValidation.createManifest(assets.refs.fighter, {
   *   provenance: { sourceName: "Quaternius", license: "CC0-1.0", approvalStatus: "approved" }
   * });
   * const report = gameAssetValidation.validateQuaterniusGameReadyFighter(manifest, { animation: { requiredClips: ["idle"] } });
   * console.log(report.summary.errors, report.checks.at(-1)?.status); // the last check is "quaternius.source-family"
   */
  validateQuaterniusGameReadyFighter: validateQuaterniusGameReadyFighterAsset,
  /**
   * Runs only the bounds checks of a manifest against a bounds policy (`evaluateGameAssetBounds`).
   *
   * @example
   * import { defineModelAssets } from "@aura3d/engine";
   * import { gameAssetValidation } from "@aura3d/engine/devtools";
   *
   * const assets = defineModelAssets({ kart: { url: "/models/kart.glb", sha256: "3c".repeat(32), bounds: [1.2, 0.8, 2.1] } });
   * const manifest = gameAssetValidation.createManifest(assets.refs.kart);
   * const checks = gameAssetValidation.evaluateBounds(manifest, { maxDimension: 2 });
   * console.log(checks.map((check) => `${check.id}=${check.status}`)); // the last entry is "bounds.max-dimension=fail"
   */
  evaluateBounds: evaluateGameAssetBounds,
  /**
   * Runs only the orientation checks of a manifest against an orientation policy (`evaluateGameAssetOrientation`).
   *
   * @example
   * import { defineModelAssets } from "@aura3d/engine";
   * import { gameAssetValidation } from "@aura3d/engine/devtools";
   *
   * const assets = defineModelAssets({ kart: { url: "/models/kart.glb", sha256: "3c".repeat(32) } });
   * const manifest = gameAssetValidation.createManifest(assets.refs.kart, {
   *   orientation: { upAxis: "y", forwardAxis: "-z", pivot: "center" }
   * });
   * const checks = gameAssetValidation.evaluateOrientation(manifest, { forwardAxis: ["z", "-z"] });
   * console.log(checks.every((check) => check.status === "pass")); // true
   */
  evaluateOrientation: evaluateGameAssetOrientation,
  /**
   * Runs only the animation clip checks of a manifest against an animation policy
   * (`evaluateGameAssetAnimationClips`).
   *
   * @example
   * import { defineModelAssets } from "@aura3d/engine";
   * import { gameAssetValidation } from "@aura3d/engine/devtools";
   *
   * const assets = defineModelAssets({ hero: { url: "/models/hero.glb", sha256: "2b".repeat(32) } });
   * const manifest = gameAssetValidation.createManifest(assets.refs.hero, {
   *   animations: [{ name: "Idle", role: "idle", duration: 2.4 }, { name: "Run", role: "run", duration: 0.8 }]
   * });
   * const checks = gameAssetValidation.evaluateAnimationClips(manifest, { requiredClips: ["idle", "run", "jump"] });
   * console.log(checks.filter((check) => check.status === "fail").map((check) => check.id)); // ["animation.required.jump"]
   */
  evaluateAnimationClips: evaluateGameAssetAnimationClips,
  /**
   * Turns a `[width, height, depth]` size in metres into bounds for a box standing on the ground
   * (`gameAssetBoundsFromSize`).
   *
   * @example
   * import { gameAssetValidation } from "@aura3d/engine/devtools";
   *
   * const bounds = gameAssetValidation.boundsFromSize([1.2, 0.8, 2.1]);
   * console.log(bounds.center, bounds.min, bounds.source); // [0, 0.4, 0] [-0.6, 0, -1.05] "manual"
   */
  boundsFromSize: gameAssetBoundsFromSize,
  /**
   * Type guard for a typed model asset ref (`isAuraGameModelAssetRef`).
   *
   * @example
   * import { defineModelAssets } from "@aura3d/engine";
   * import { gameAssetValidation } from "@aura3d/engine/devtools";
   *
   * const assets = defineModelAssets({ crate: { url: "/models/crate.glb", sha256: "1a".repeat(32) } });
   * const input: unknown = assets.refs.crate;
   * if (gameAssetValidation.isModelAssetRef(input)) console.log(input.id, input.url); // "crate" "/models/crate.glb"
   */
  isModelAssetRef: isAuraGameModelAssetRef,
  /** The 15 fighting-game clip roles (`fightingGameAnimationRoles`). */
  fightingAnimationRoles: fightingGameAnimationRoles
} as const;
