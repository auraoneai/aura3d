import type { AnimationPose } from "@aura3d/animation";
import type { AuraResolvedFootPlanting } from "./FootPlanting.js";
import { footPlanting } from "./FootPlanting.js";
import { animation } from "./nodes/animation.js";

export type RuntimeNodeVec3 = readonly [number, number, number];
export type RuntimeNodeMorphTargetWeights = Readonly<Record<string, number>>;

export interface AuraRuntimeNodeBounds {
  readonly kind: "aura-runtime-node-bounds";
  readonly center: RuntimeNodeVec3;
  readonly size: RuntimeNodeVec3;
  readonly min: RuntimeNodeVec3;
  readonly max: RuntimeNodeVec3;
  readonly radius: number;
}

export type AuraRuntimeNodeEffectKind =
  | "hit-spark"
  | "block-spark"
  | "dash-trail"
  | "impact-flash"
  | "aura-burst"
  | "shockwave"
  | "custom";

export interface AuraRuntimeNodeEffectAttachment {
  readonly id?: string;
  readonly kind: AuraRuntimeNodeEffectKind;
  readonly position?: RuntimeNodeVec3;
  readonly color?: string;
  readonly intensity?: number;
  readonly duration?: number;
  readonly metadata?: Record<string, unknown>;
}

export interface RuntimeNodeAnimationSpecLike {
  readonly clip?: string;
  readonly loop?: boolean;
  readonly speed?: number;
  readonly startTime?: number;
  readonly duration?: number;
  readonly captureTime?: number;
  readonly easing?: "linear" | "easeInOut";
  readonly metadata?: Record<string, unknown>;
}

/** Live physical movement authority; navigation supplies steering before this callback. */
export interface AuraRootMotionClipSample {
  readonly playbackId: string;
  readonly clipName: string;
  readonly time: number;
  readonly weight: number;
  readonly loop: boolean;
  readonly additive: boolean;
}

export interface AuraRootMotionBinding {
  readonly target: string;
  /** Commit accepted movement to the physical body and runtime node exactly once. */
  readonly move: (requestedWorldDelta: RuntimeNodeVec3) => RuntimeNodeVec3;
  readonly onSample?: (sample: { readonly requested: RuntimeNodeVec3; readonly accepted: RuntimeNodeVec3; readonly rejected: RuntimeNodeVec3 }) => void;
}

export interface AuraRuntimeNodeAnimationBindingMetadata {
  readonly kind: "aura-runtime-node-animation-binding";
  readonly controllerId?: string;
  readonly bindingId?: string;
  readonly activeClipId?: string;
  readonly playbackId?: string;
  readonly layer?: string;
  readonly layerRole?: string;
  readonly bodyMask?: string;
  readonly localTime?: number;
  readonly captureTime?: number;
  readonly loop?: boolean;
  readonly speed?: number;
  readonly eventSource?: string;
  readonly retargeted?: boolean;
  readonly poseBakedFallback?: boolean;
  readonly sourceAssetId?: string;
  readonly sourceAssetName?: string;
  /**
   * Foot planting (E2): resolved once at controller bind and carried in-memory to the
   * typed GLB actor. Never serialized — ground functions do not survive JSON.
   */
  readonly footPlanting?: AuraResolvedFootPlanting;
  readonly rootMotion?: AuraRootMotionBinding;
  readonly rootMotionTime?: number;
  readonly rootMotionSamples?: readonly AuraRootMotionClipSample[];
  readonly metadata?: Record<string, unknown>;
}

export interface AuraRuntimeNodeAnimationPoseBindingMetadata {
  readonly kind: "aura-runtime-node-animation-pose";
  readonly controllerId?: string;
  readonly bindingId?: string;
  readonly activeClipId?: string;
  readonly playbackId?: string;
  readonly localTime?: number;
  readonly captureTime?: number;
  readonly boneCount: number;
  readonly morphTargetCount: number;
  readonly sourceAssetId?: string;
  readonly sourceAssetName?: string;
  readonly metadata?: Record<string, unknown>;
}

export interface AuraRuntimeNodeImportedAssetEvidence {
  readonly kind: "aura-runtime-node-imported-asset-evidence";
  readonly assetId: string;
  readonly nodeId?: string | undefined;
  readonly skeleton?: {
    readonly boneCount: number;
    readonly boneNames: readonly string[];
  } | undefined;
  readonly clips: readonly string[];
  readonly activeClip?: string | undefined;
  readonly skinningPalette?: {
    readonly jointCount: number;
    readonly matrixCount: number;
    readonly updated: boolean;
  } | undefined;
  readonly morphTargets: readonly string[];
  readonly activeMorphTargets: RuntimeNodeMorphTargetWeights;
  readonly missingMorphTargets: readonly string[];
  readonly bounds?: AuraRuntimeNodeBounds | undefined;
  /** Posed (skinned) world bounds; opt-in via the `aura:evidence-deformed-bounds` runtime tag. */
  readonly deformedBounds?: AuraRuntimeNodeBounds | undefined;
  readonly renderItemCount: number;
  readonly skinnedRenderItemCount: number;
  readonly morphRenderItemCount: number;
  readonly diagnostics: readonly AuraRuntimeNodeImportedAssetDiagnostic[];
}

export interface AuraRuntimeNodeImportedAssetDiagnostic {
  readonly severity: "info" | "warning" | "error";
  readonly code:
    | "missing-clip"
    | "missing-bone"
    | "missing-morph"
    | "missing-skeleton"
    | "missing-skinning-palette"
    | "missing-render-items";
  readonly message: string;
}

export interface AuraRuntimeNodeImportedAssetEvidenceInput {
  readonly assetId: string;
  readonly nodeId?: string | undefined;
  readonly skeletonBones?: readonly string[] | undefined;
  readonly clips?: readonly string[] | undefined;
  readonly activeClip?: string | undefined;
  readonly skinningPalette?: {
    readonly jointCount: number;
    readonly matrixCount?: number | undefined;
    readonly updated?: boolean | undefined;
  } | undefined;
  readonly morphTargets?: readonly string[] | undefined;
  readonly activeMorphTargets?: RuntimeNodeMorphTargetWeights | undefined;
  readonly missingMorphTargets?: readonly string[] | undefined;
  readonly bounds?: AuraRuntimeNodeBounds | RuntimeNodeBoundsInput | undefined;
  readonly deformedBounds?: AuraRuntimeNodeBounds | undefined;
  readonly renderItemCount?: number | undefined;
  readonly skinnedRenderItemCount?: number | undefined;
  readonly morphRenderItemCount?: number | undefined;
  readonly requiredClips?: readonly string[] | undefined;
  readonly requiredBones?: readonly string[] | undefined;
  readonly requiredMorphTargets?: readonly string[] | undefined;
}

export interface RuntimeNodeBoundsInput {
  readonly position?: RuntimeNodeVec3;
  readonly scale?: number | RuntimeNodeVec3;
  readonly size?: number | RuntimeNodeVec3;
}

export interface RuntimeNodeHandleLike {
  readonly id: string;
  readonly kind: string;
  readonly name?: string;
  readonly tags: readonly string[];
  position: RuntimeNodeVec3;
  rotation: RuntimeNodeVec3;
  scale: number | RuntimeNodeVec3;
  visible: boolean;
  setPosition(x: number, y: number, z: number): this;
  translate(x: number, y: number, z: number): this;
  setRotation(x: number, y: number, z: number): this;
  setScale(scale: number | RuntimeNodeVec3): this;
  setVisible(visible: boolean): this;
  play?(clip: string, options?: Omit<RuntimeNodeAnimationSpecLike, "clip">): this;
  setAnimation?(animation: RuntimeNodeAnimationSpecLike | undefined): this;
  setAnimationBinding?(binding: AuraRuntimeNodeAnimationBindingMetadata | undefined): this;
  setAnimationPose?(pose: AnimationPose | undefined, metadata?: AuraRuntimeNodeAnimationPoseBindingMetadata): this;
  animationPose?(): AnimationPose | undefined;
  setImportedAssetEvidence?(evidence: AuraRuntimeNodeImportedAssetEvidence | undefined): this;
  importedAssetEvidence?(): AuraRuntimeNodeImportedAssetEvidence | undefined;
  setMorphTarget?(name: string, weight: number): this;
  setMorphTargets?(weights: RuntimeNodeMorphTargetWeights): this;
  morphTargets?(): RuntimeNodeMorphTargetWeights;
  /** First-class named morph-influence API: read a target's weight, or set it. */
  morphInfluence?(name: string, weight?: number): this | number;
  snapshot(): unknown;
}

/**
 * Builds the evidence record of an imported model from facts you supply: bone names, clip names, the skinning
 * palette, morph targets, bounds and render item counts. Duplicate names are removed. Each name in `requiredClips`,
 * `requiredBones` or `requiredMorphTargets` that is absent becomes an error diagnostic, and a record without bones,
 * without a skinning palette or without render items gets a warning each. The input's `deformedBounds`,
 * `footPlantingConfigured` and `last*` fields are not copied to the record. Pure and synchronous.
 *
 * @example
 * import { createRuntimeNodeImportedAssetEvidence } from "@aura3d/engine/devtools";
 *
 * const evidence = createRuntimeNodeImportedAssetEvidence({
 *   assetId: "hero",
 *   nodeId: "player",
 *   skeletonBones: ["Hips", "Spine", "Head"],
 *   clips: ["Idle", "Run"],
 *   activeClip: "Run",
 *   skinningPalette: { jointCount: 3 },
 *   renderItemCount: 2,
 *   requiredClips: ["Idle", "Jump"]
 * });
 * console.log(evidence.skeleton?.boneCount, evidence.diagnostics.map((entry) => entry.code)); // 3 ["missing-clip"]
 */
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
    ...(input.bounds ? { bounds: isRuntimeNodeBounds(input.bounds) ? input.bounds : calculateRuntimeNodeBounds(input.bounds) } : {}),
    renderItemCount: input.renderItemCount ?? 0,
    skinnedRenderItemCount: input.skinnedRenderItemCount ?? 0,
    morphRenderItemCount: input.morphRenderItemCount ?? 0,
    diagnostics
  };
}

export interface RuntimeNodeModelBoundsInput {
  /** Model-space box (e.g. loaded GLB bounds or manifest `boundsMetadata`). */
  readonly min: RuntimeNodeVec3;
  readonly max: RuntimeNodeVec3;
  readonly position?: RuntimeNodeVec3;
  readonly scale?: number | RuntimeNodeVec3;
}

/**
 * World-space bounds from a model-space {min,max} box under a live transform.
 * Unlike `calculateRuntimeNodeBounds` (a size centered on the position), this
 * preserves the real model-box anchor — a GLB authored min-Y-at-zero keeps its
 * feet at the node position instead of sinking half its height below it.
 */
export function calculateRuntimeNodeModelBounds(input: RuntimeNodeModelBoundsInput): AuraRuntimeNodeBounds {
  const center = vec3(input.position, [0, 0, 0]);
  const scale = scaleToVec3(input.scale, [1, 1, 1]);
  const min = [0, 1, 2].map((axis) =>
    Math.min(center[axis] + input.min[axis] * scale[axis], center[axis] + input.max[axis] * scale[axis])
  ) as unknown as RuntimeNodeVec3;
  const max = [0, 1, 2].map((axis) =>
    Math.max(center[axis] + input.min[axis] * scale[axis], center[axis] + input.max[axis] * scale[axis])
  ) as unknown as RuntimeNodeVec3;
  const size: RuntimeNodeVec3 = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const half: RuntimeNodeVec3 = [size[0] / 2, size[1] / 2, size[2] / 2];
  return {
    kind: "aura-runtime-node-bounds",
    center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2],
    size,
    min,
    max,
    radius: Math.sqrt(half[0] * half[0] + half[1] * half[1] + half[2] * half[2])
  };
}

export function calculateRuntimeNodeBounds(input: RuntimeNodeBoundsInput): AuraRuntimeNodeBounds {
  const center = vec3(input.position, [0, 0, 0]);
  const size = multiplyVec3(scaleToVec3(input.size, [1, 1, 1]), scaleToVec3(input.scale, [1, 1, 1])).map((value) =>
    Math.max(0.0001, Math.abs(value))
  ) as unknown as RuntimeNodeVec3;
  const half: RuntimeNodeVec3 = [size[0] / 2, size[1] / 2, size[2] / 2];
  const min: RuntimeNodeVec3 = [center[0] - half[0], center[1] - half[1], center[2] - half[2]];
  const max: RuntimeNodeVec3 = [center[0] + half[0], center[1] + half[1], center[2] + half[2]];
  return {
    kind: "aura-runtime-node-bounds",
    center,
    size,
    min,
    max,
    radius: Math.sqrt(half[0] * half[0] + half[1] * half[1] + half[2] * half[2])
  };
}

export function createRuntimeNodeEffectAttachment(
  kind: AuraRuntimeNodeEffectKind,
  options: Omit<AuraRuntimeNodeEffectAttachment, "kind"> = {}
): AuraRuntimeNodeEffectAttachment {
  return {
    ...options,
    kind
  };
}

export function runtimeNodeHasTag(node: { readonly tags?: readonly string[] }, tag: string): boolean {
  return Boolean(node.tags?.includes(tag));
}

function vec3(value: RuntimeNodeVec3 | undefined, fallback: RuntimeNodeVec3): RuntimeNodeVec3 {
  return value ? [value[0], value[1], value[2]] : fallback;
}

function scaleToVec3(value: number | RuntimeNodeVec3 | undefined, fallback: RuntimeNodeVec3): RuntimeNodeVec3 {
  if (typeof value === "number") return [value, value, value];
  return value ? [value[0], value[1], value[2]] : fallback;
}

function multiplyVec3(a: RuntimeNodeVec3, b: RuntimeNodeVec3): RuntimeNodeVec3 {
  return [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
}

function isRuntimeNodeBounds(value: AuraRuntimeNodeBounds | RuntimeNodeBoundsInput): value is AuraRuntimeNodeBounds {
  return (value as AuraRuntimeNodeBounds).kind === "aura-runtime-node-bounds";
}
