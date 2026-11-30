// PRD-15 Phase 3 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.

import type { AnimationPose } from "@aura3d/animation";
import type { AuraRuntimeNodeBounds, RuntimeNodeBoundsInput } from "./RuntimeNodeHandle";
import type { AuraRuntimeNodeImportedAssetEvidence, AuraRuntimeNodeImportedAssetDiagnostic, AuraRuntimeNodeImportedAssetEvidenceInput } from "./nodes/types.js";
import { calculateRuntimeNodeBounds } from "./RuntimeNodeHandle";
import { translation } from "./sceneMath.js";

export function createRuntimeNodeImportedAssetEvidence(
  input: AuraRuntimeNodeImportedAssetEvidenceInput
): AuraRuntimeNodeImportedAssetEvidence {
  const clips = [...new Set(input.clips ?? [])];
  const bones = [...new Set(input.skeletonBones ?? [])];
  const morphTargets = [...new Set(input.morphTargets ?? [])];
  const diagnostics: AuraRuntimeNodeImportedAssetDiagnostic[] = [];
  for (const clip of input.requiredClips ?? []) {
    if (!clips.includes(clip)) diagnostics.push({ severity: "error", code: "missing-clip", message: `Missing imported animation clip "${clip}".` });
  }
  for (const bone of input.requiredBones ?? []) {
    if (!bones.includes(bone)) diagnostics.push({ severity: "error", code: "missing-bone", message: `Missing imported skeleton bone "${bone}".` });
  }
  for (const morph of input.requiredMorphTargets ?? []) {
    if (!morphTargets.includes(morph)) diagnostics.push({ severity: "error", code: "missing-morph", message: `Missing imported morph target "${morph}".` });
  }
  if (bones.length === 0) diagnostics.push({ severity: "warning", code: "missing-skeleton", message: "Imported asset evidence has no skeleton bones." });
  if (!input.skinningPalette) diagnostics.push({ severity: "warning", code: "missing-skinning-palette", message: "Imported asset evidence has no skinning palette." });
  if ((input.renderItemCount ?? 0) < 1) diagnostics.push({ severity: "warning", code: "missing-render-items", message: "Imported asset evidence has no render items." });
  return {
    kind: "aura-runtime-node-imported-asset-evidence",
    assetId: input.assetId,
    ...(input.nodeId ? { nodeId: input.nodeId } : {}),
    ...(bones.length > 0 ? { skeleton: { boneCount: bones.length, boneNames: bones } } : {}),
    clips,
    ...(input.activeClip ? { activeClip: input.activeClip } : {}),
    ...(input.skinningPalette ? {
      skinningPalette: {
        jointCount: input.skinningPalette.jointCount,
        matrixCount: input.skinningPalette.matrixCount ?? input.skinningPalette.jointCount,
        updated: input.skinningPalette.updated ?? true
      }
    } : {}),
    morphTargets,
    activeMorphTargets: { ...(input.activeMorphTargets ?? {}) },
    missingMorphTargets: [...(input.missingMorphTargets ?? [])],
    ...(input.bounds ? { bounds: isRuntimeNodeEvidenceBounds(input.bounds) ? input.bounds : calculateRuntimeNodeBounds(input.bounds) } : {}),
    ...(input.deformedBounds ? { deformedBounds: input.deformedBounds } : {}),
    renderItemCount: input.renderItemCount ?? 0,
    skinnedRenderItemCount: input.skinnedRenderItemCount ?? 0,
    morphRenderItemCount: input.morphRenderItemCount ?? 0,
    ...(input.lastMaterialTracksApplied !== undefined ? { lastMaterialTracksApplied: input.lastMaterialTracksApplied } : {}),
    ...(input.lastLightTracksApplied !== undefined ? { lastLightTracksApplied: input.lastLightTracksApplied } : {}),
    ...(input.lastFootPlantingGroundedFeet !== undefined ? { lastFootPlantingGroundedFeet: input.lastFootPlantingGroundedFeet } : {}),
    ...(input.lastFootPlantingTargetError !== undefined ? { lastFootPlantingTargetError: input.lastFootPlantingTargetError } : {}),
    ...(input.lastFootPlantingHipOffset !== undefined ? { lastFootPlantingHipOffset: input.lastFootPlantingHipOffset } : {}),
    ...(input.lastFootPlantingMissingLegs !== undefined ? { lastFootPlantingMissingLegs: [...input.lastFootPlantingMissingLegs] } : {}),
    ...(input.lastFootPlantingDeformation !== undefined ? { lastFootPlantingDeformation: input.lastFootPlantingDeformation.map(leg => ({ ...leg })) } : {}),
    ...(input.lastFootPlantingSurfaces !== undefined ? { lastFootPlantingSurfaces: input.lastFootPlantingSurfaces.map(point => ({ ...point, worldPosition: [...point.worldPosition] as const })) } : {}),
    ...(input.lastFootPlantingFeet !== undefined ? { lastFootPlantingFeet: input.lastFootPlantingFeet.map(foot => ({ ...foot, worldPosition: [...foot.worldPosition] as const })) } : {}),
    ...(input.footPlantingConfigured !== undefined ? { footPlantingConfigured: input.footPlantingConfigured } : {}),
    diagnostics
  };
}

// Pose transforms may arrive as `[x, y, z(, w)]` tuples as well as `{ x, y, z(, w) }` objects. Spreading a tuple yields
// `{ 0, 1, 2, 3 }`, which the glTF runtime rejects for the whole pose (the actor silently falls back to its bind pose),
// so tuples are normalised to object form here.
function cloneVecLike<T>(v: T): T {
  return (Array.isArray(v) ? { x: v[0], y: v[1], z: v[2] } : { ...(v as object) }) as T;
}
function cloneQuatLike<T>(q: T): T {
  return (Array.isArray(q) ? { x: q[0], y: q[1], z: q[2], w: q[3] } : { ...(q as object) }) as T;
}

export function cloneRuntimeAnimationPose(pose: AnimationPose): AnimationPose {
  return {
    bones: Object.fromEntries(
      Object.entries(pose.bones ?? {}).map(([bone, transform]) => [
        bone,
        {
          position: transform.position ? cloneVecLike(transform.position) : undefined,
          rotation: transform.rotation ? cloneQuatLike(transform.rotation) : undefined,
          scale: transform.scale ? cloneVecLike(transform.scale) : undefined
        }
      ])
    ),
    morphTargets: pose.morphTargets ? { ...pose.morphTargets } : undefined,
    rootMotion: pose.rootMotion
      ? {
          translation: pose.rootMotion.translation ? { ...pose.rootMotion.translation } : undefined,
          rotation: pose.rootMotion.rotation ? { ...pose.rootMotion.rotation } : undefined
        }
      : undefined,
    metadata: pose.metadata ? { ...pose.metadata } : undefined,
    mode: pose.mode
  };
}

/**
 * Returns a copy of an imported-asset evidence record in which the skeleton, clips, skinning palette, morph target
 * lists, bounds and diagnostics are new arrays and objects, so the copy can be stored or changed without affecting
 * the original. Other fields are copied by reference.
 *
 * @example
 * import { cloneRuntimeImportedAssetEvidence, createRuntimeNodeImportedAssetEvidence } from "@aura3d/engine/devtools";
 *
 * const live = createRuntimeNodeImportedAssetEvidence({
 *   assetId: "hero", skeletonBones: ["Hips", "Spine"], clips: ["Idle", "Run"],
 *   skinningPalette: { jointCount: 2 }, renderItemCount: 1
 * });
 * const stored = cloneRuntimeImportedAssetEvidence(live);
 * console.log(stored.clips, stored.clips !== live.clips); // ["Idle", "Run"] true
 */
export function cloneRuntimeImportedAssetEvidence(evidence: AuraRuntimeNodeImportedAssetEvidence): AuraRuntimeNodeImportedAssetEvidence {
  return {
    ...evidence,
    skeleton: evidence.skeleton
      ? { boneCount: evidence.skeleton.boneCount, boneNames: [...evidence.skeleton.boneNames] }
      : undefined,
    clips: [...evidence.clips],
    skinningPalette: evidence.skinningPalette ? { ...evidence.skinningPalette } : undefined,
    morphTargets: [...evidence.morphTargets],
    activeMorphTargets: { ...evidence.activeMorphTargets },
    missingMorphTargets: [...evidence.missingMorphTargets],
    bounds: evidence.bounds
      ? {
          ...evidence.bounds,
          center: [...evidence.bounds.center],
          size: [...evidence.bounds.size],
          min: [...evidence.bounds.min],
          max: [...evidence.bounds.max]
        }
      : undefined,
    ...(evidence.deformedBounds ? {
      deformedBounds: {
        ...evidence.deformedBounds,
        center: [...evidence.deformedBounds.center],
        size: [...evidence.deformedBounds.size],
        min: [...evidence.deformedBounds.min],
        max: [...evidence.deformedBounds.max]
      }
    } : {}),
    diagnostics: evidence.diagnostics.map((diagnostic) => ({ ...diagnostic }))
  };
}

function isRuntimeNodeEvidenceBounds(value: AuraRuntimeNodeBounds | RuntimeNodeBoundsInput): value is AuraRuntimeNodeBounds {
  return (value as AuraRuntimeNodeBounds).kind === "aura-runtime-node-bounds";
}

export function sanitizeRuntimeMorphWeight(weight: number): number {
  if (!Number.isFinite(weight)) return 0;
  return Math.max(0, Math.min(1, weight));
}

/**
 * SA-05 (lane L8): runtime-node tag that opts morph weights out of the [0, 1]
 * clamp — negative influences and exaggeration past 1.0 (three permits any
 * finite `morphTargetInfluences` entry) pass through to the actor. Non-finite
 * weights still sanitize to 0.
 */
export const AURA_UNCLAMPED_MORPH_WEIGHTS_TAG = "aura:morph-unclamped";
/** Runtime tag: publish per-frame posed (skinned) world bounds as `importedAssetEvidence().deformedBounds`. */
export const AURA_DEFORMED_BOUNDS_EVIDENCE_TAG = "aura:evidence-deformed-bounds";

export function sanitizeRuntimeMorphWeightUnclamped(weight: number): number {
  return Number.isFinite(weight) ? weight : 0;
}

/** Picks the morph-weight sanitizer for a runtime node's tag set (SA-05 opt-in). */
export function runtimeMorphWeightSanitizer(tags: readonly string[] | undefined): (weight: number) => number {
  return tags?.includes(AURA_UNCLAMPED_MORPH_WEIGHTS_TAG) === true
    ? sanitizeRuntimeMorphWeightUnclamped
    : sanitizeRuntimeMorphWeight;
}
