import { createPromptAnimationIssue, type PromptAnimationId, type PromptAnimationValidationIssue } from "./PromptAnimationContract.js";

/**
 * What an animation asset is in an episode: a character, a prop, a set, an environment or an audio file. Sets and
 * environments are counted together as sets.
 */
export type AnimationAssetManifestKind = "character" | "prop" | "set" | "environment" | "audio";
/**
 * An optional label for the kind of asset an entry is expected to be. It is stored on the entry and read by no check
 * in this module.
 */
export type AnimationAssetProfile = "animation-character" | "animation-set" | "animation-prop" | "audio-dialogue" | "audio-sfx" | "environment";

/**
 * One asset used by an animated episode, with the facts the readiness check needs: its typed asset key, licence and,
 * for a character, whether it can show mouth motion.
 */
export interface AnimationAssetManifestEntry {
  readonly id: PromptAnimationId;
  readonly kind: AnimationAssetManifestKind;
  /** The generated typed asset key, written as `assets.<name>`. Any other form is reported as an error. */
  readonly assetId: string;
  readonly profile?: AnimationAssetProfile | undefined;
  readonly style: string;
  /** Licence of the asset. An empty string is reported as an error. */
  readonly license: string;
  readonly sourcePage?: string | undefined;
  readonly attribution?: string | undefined;
  /** Whether the character can lip-sync. A character needs this or `mouthCueReady` to pass. */
  readonly lipSyncReady?: boolean;
  /** Overrides the typed-reference count for this entry. Default: whether `assetId` starts with `assets.`. */
  readonly typedAssetReference?: boolean | undefined;
  /** Whether the character can show mouth cues by other means. Counts the same as `lipSyncReady`. */
  readonly mouthCueReady?: boolean | undefined;
  /** For a set or environment, `false` is reported as an error. Leaving it out is accepted. */
  readonly setReady?: boolean | undefined;
  /** For an audio entry, `false` is reported as an error. Leaving it out is accepted. */
  readonly audioReady?: boolean | undefined;
  readonly emotionSupport?: readonly string[];
  readonly animationClips?: readonly string[];
  readonly materialPreview?: {
    readonly materialCount: number;
    readonly swatches: readonly string[];
    readonly celShadingReady?: boolean | undefined;
  } | undefined;
  readonly preview?: {
    readonly thumbnailPath?: string | undefined;
    readonly orbitPreview?: boolean | undefined;
    readonly zoomPreview?: boolean | undefined;
    readonly animationPreviewClips?: readonly string[] | undefined;
  } | undefined;
  readonly metadata?: Readonly<Record<string, string | number | boolean | readonly string[]>> | undefined;
}

/**
 * The list of assets of an animated episode together with its readiness summary, as returned by
 * `defineAnimationAssetManifest`.
 */
export interface AnimationAssetManifest {
  readonly kind: "animation-asset-manifest";
  readonly entries: readonly AnimationAssetManifestEntry[];
  readonly readiness: AnimationAssetManifestReadiness;
}

/**
 * Counts of the entries by kind, how many can show mouth motion and how many use a typed asset key, plus the issues
 * found. The manifest is ready when `issues` contains no error.
 */
export interface AnimationAssetManifestReadiness {
  readonly characterCount: number;
  /** Entries of kind `"set"` or `"environment"`. */
  readonly setCount: number;
  readonly propCount: number;
  readonly audioCount: number;
  /** Entries with `lipSyncReady` or `mouthCueReady`. */
  readonly lipSyncReadyCount: number;
  readonly typedAssetReferenceCount: number;
  readonly issues: readonly PromptAnimationValidationIssue[];
}

/**
 * Wraps a list of animation asset entries into a manifest and computes its readiness at once. The entries are kept by
 * reference and not copied. Read `manifest.readiness.issues` to see what is wrong.
 *
 * @example
 * import { defineAnimationAssetManifest } from "@aura3d/engine/devtools";
 *
 * const manifest = defineAnimationAssetManifest([
 *   { id: "pip", kind: "character", assetId: "assets.pip", style: "rounded robot", license: "CC0-1.0", lipSyncReady: true },
 *   { id: "garden", kind: "set", assetId: "assets.garden", style: "moon garden", license: "CC-BY-4.0" },
 *   { id: "nova", kind: "character", assetId: "models/nova.glb", style: "rounded robot", license: "CC0-1.0" }
 * ]);
 * console.log(manifest.readiness.characterCount, manifest.readiness.typedAssetReferenceCount); // 2 2
 * for (const issue of manifest.readiness.issues) console.log(issue.code, issue.path);
 * // animation-asset-typed-reference-missing entries.nova.assetId
 * // animation-character-mouth-readiness-missing entries.nova.lipSyncReady
 */
export function defineAnimationAssetManifest(entries: readonly AnimationAssetManifestEntry[]): AnimationAssetManifest {
  return { kind: "animation-asset-manifest", entries, readiness: createAnimationAssetManifestReadiness(entries) };
}

/**
 * Recomputes the readiness of a manifest from its entries and returns only the issues. It ignores the stored
 * `manifest.readiness`, so it is correct for a manifest that was edited or loaded from a file.
 *
 * @example
 * import { defineAnimationAssetManifest, validateAnimationAssetManifest } from "@aura3d/engine/devtools";
 *
 * const manifest = defineAnimationAssetManifest([
 *   { id: "theme", kind: "audio", assetId: "assets.theme", style: "lullaby", license: "", audioReady: false }
 * ]);
 * const errors = validateAnimationAssetManifest(manifest).filter((issue) => issue.severity === "error");
 * console.log(errors.map((issue) => issue.code)); // ["animation-asset-license-missing", "animation-audio-readiness-failed"]
 */
export function validateAnimationAssetManifest(manifest: AnimationAssetManifest): readonly PromptAnimationValidationIssue[] {
  return createAnimationAssetManifestReadiness(manifest.entries).issues;
}

/**
 * Counts a list of animation asset entries and checks each one: the asset key must start with `assets.`, a licence
 * must be present, a character needs lip-sync or mouth-cue readiness, and a set or audio entry must not be marked not
 * ready. Every problem is an error issue with a `path` to the entry field. Pure and synchronous.
 *
 * @example
 * import { createAnimationAssetManifestReadiness } from "@aura3d/engine/devtools";
 *
 * const readiness = createAnimationAssetManifestReadiness([
 *   { id: "pip", kind: "character", assetId: "assets.pip", style: "rounded robot", license: "CC0-1.0", mouthCueReady: true },
 *   { id: "seed", kind: "prop", assetId: "assets.seed", style: "glowing seed", license: "CC0-1.0" }
 * ]);
 * console.log(readiness.characterCount, readiness.propCount, readiness.lipSyncReadyCount, readiness.issues.length); // 1 1 1 0
 */
export function createAnimationAssetManifestReadiness(
  entries: readonly AnimationAssetManifestEntry[]
): AnimationAssetManifestReadiness {
  const issues: PromptAnimationValidationIssue[] = [];
  let characterCount = 0;
  let setCount = 0;
  let propCount = 0;
  let audioCount = 0;
  let lipSyncReadyCount = 0;
  let typedAssetReferenceCount = 0;

  for (const entry of entries) {
    if (entry.kind === "character") characterCount += 1;
    if (entry.kind === "set" || entry.kind === "environment") setCount += 1;
    if (entry.kind === "prop") propCount += 1;
    if (entry.kind === "audio") audioCount += 1;
    if (entry.lipSyncReady || entry.mouthCueReady) lipSyncReadyCount += 1;
    if (entry.typedAssetReference ?? entry.assetId.startsWith("assets.")) typedAssetReferenceCount += 1;

    if (!entry.assetId.startsWith("assets.")) {
      issues.push(
        createPromptAnimationIssue("error", "animation-asset-typed-reference-missing", `Animation asset "${entry.id}" must reference a generated typed asset key such as assets.${entry.id}.`, {
          path: `entries.${entry.id}.assetId`
        })
      );
    }
    if (!entry.license) {
      issues.push(createPromptAnimationIssue("error", "animation-asset-license-missing", `Animation asset "${entry.id}" needs a license.`, {
        path: `entries.${entry.id}.license`
      }));
    }
    if (entry.kind === "character" && !(entry.lipSyncReady || entry.mouthCueReady)) {
      issues.push(
        createPromptAnimationIssue("error", "animation-character-mouth-readiness-missing", `Character asset "${entry.id}" needs lip-sync, mouth cue, or blendshape readiness evidence.`, {
          path: `entries.${entry.id}.lipSyncReady`
        })
      );
    }
    if ((entry.kind === "set" || entry.kind === "environment") && entry.setReady === false) {
      issues.push(createPromptAnimationIssue("error", "animation-set-readiness-failed", `Set asset "${entry.id}" is marked not ready.`, {
        path: `entries.${entry.id}.setReady`
      }));
    }
    if (entry.kind === "audio" && entry.audioReady === false) {
      issues.push(createPromptAnimationIssue("error", "animation-audio-readiness-failed", `Audio asset "${entry.id}" is marked not ready.`, {
        path: `entries.${entry.id}.audioReady`
      }));
    }
  }

  return {
    characterCount,
    setCount,
    propCount,
    audioCount,
    lipSyncReadyCount,
    typedAssetReferenceCount,
    issues
  };
}
