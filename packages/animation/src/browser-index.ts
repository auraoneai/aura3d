export * from "./Keyframe.js";
export * from "./AnimationTrack.js";
export * from "./AnimationClip.js";
export * from "./AnimationEvents.js";
export * from "./AnimationAction.js";
export * from "./AnimationMixer.js";
export * from "./AnimationLayer.js";
export * from "./Bone.js";
export * from "./Skeleton.js";
export * from "./Skinning.js";
export * from "./BlendTree.js";
export * from "./Inertialization.js";
export * from "./AnimationStateMachine.js";
export * from "./RootMotion.js";
export * from "./MotionQuality.js";
export * from "./LocomotionController.js";
export * from "./SceneAnimationBridge.js";
export * from "./PropertyBinding.js";
export * from "./AnimationObjectGroup.js";
export {
  AnimationUtils,
  arraySlice,
  convertArray,
  isTypedArray,
  getKeyframeOrder,
  sortedArray,
  subclip,
  trimClip,
  optimize,
  merge,
  makeClipAdditive,
  isClipAdditive,
  type AdditiveReference
} from "./AnimationUtils.js";
export * from "./ECSAnimationBridge.js";
export {
  AnimationClipCreator, cloneClip, createClipFromMorphTargetSequence, createClipsFromMorphTargetSequences, findClipByName,
  flattenJSON, optimizeClip, resetClipDuration, trimClipTracks, validateClip
} from "./clipHelpers.js";
export type { FlatKeyframeSource, MorphTargetSequenceEntry } from "./clipHelpers.js";
export {
  cloneTrack, getTrackInterpolation, getTrackTimes, getTrackValues, optimizeTrack, scaleTrack, setTrackInterpolation,
  shiftTrack, trimTrack, validateTrack
} from "./trackEditing.js";
export {
  averagedSlopeInterpolant, BezierKeyframeTrack, InterpolateBezier, InterpolateDiscrete, InterpolateLinear, InterpolateSmooth,
  InterpolationModes, interpolationModeFromCode, interpolationModeToCode, sampleTimedBezier, solveBezierParameter, splitTimedBezier, validateTangentTime
} from "./trackInterpolants.js";
export type { BezierTrackTangents, TrackInterpolant, TrackInterpolantSegment } from "./trackInterpolants.js";
export { SkeletonUtils, cloneSkinnedHierarchy, parallelTraverse, poseSkeletonFromClip, retargetClip, retargetPose } from "./SkeletonUtils.js";
export type { RetargetClipOptions, RetargetOptions, SkinnedHierarchyNode } from "./SkeletonUtils.js";
export * from "./IK.js";
export { CcdIkDebugLines, CcdIkSolver, clampEulerXYZ, eulerXYZToQuat, limitToHinge, quatToEulerXYZ } from "./CcdIkSolver.js";
export type { CcdIkChain, CcdIkChainResult, CcdIkLink } from "./CcdIkSolver.js";
export * from "./FootIk.js";
export * from "./SpringBones.js";
export * from "./experimental/CrowdAnimation.js";
export * from "./AnimationClipEvents.js";
export { AnimationClipRegistry, createAnimationClipRegistry, validateAnimationClipMap, validateAnimationStudioClipMap } from "./AnimationClipRegistry.js";
export { createAnimationAnimationStateGraph, createLocomotionAnimationStateGraph, sampleAnimationAnimationStateGraph } from "./AnimationStateGraph.js";
export * from "./LocomotionKit.js";
export * from "./FighterAnimationAdapter.js";
export type {
  AnimationClipDefinition,
  AnimationClipId,
  AnimationClipManifest,
  AnimationClipRegistryDiagnostic,
  AnimationClipRegistryDiagnosticSeverity,
  AnimationClipRegistryOptions,
  AnimationClipSampleContext,
  AnimationClipSampler,
  AnimationKeyframe,
  AnimationTrack as AnimationClipTrack,
  AnimationTrackTarget,
  AnimationClipMapReadiness,
  AnimationClipMapReadinessOptions,
  RegisteredAnimationClip
} from "./AnimationClipRegistry.js";
export * from "./AnimationController.js";
export * from "./HumanoidRetargeting.js";
export * from "./HumanoidBoneInference.js";
export * from "./RigQuality.js";
export * from "./library/standardHumanoidClips.js";
export * from "./library/performanceStateGraph.js";
export { AnimationClipThreeCompat } from "./threejs-compatibility/AnimationClip.js";
export type { ThreeCompatKeyframeTrack, ThreeCompatLoopMode } from "./threejs-compatibility/AnimationClip.js";
export { AnimationActionThreeCompat } from "./threejs-compatibility/AnimationAction.js";
export { AnimationMixerThreeCompat } from "./threejs-compatibility/AnimationMixer.js";
export { SkeletonThreeCompat } from "./threejs-compatibility/Skeleton.js";
export type { ThreeCompatBone } from "./threejs-compatibility/Skeleton.js";
export { SkinnedMeshThreeCompat } from "./threejs-compatibility/SkinnedMesh.js";
export { MorphTargetMixerThreeCompat } from "./threejs-compatibility/MorphTargetMixer.js";
export type { ThreeCompatMorphTargetWeight } from "./threejs-compatibility/MorphTargetMixer.js";
export {
  createThreeCompatAnimationDiagnostics,
  inspectThreeCompatAnimatedAssets,
  THREE_COMPAT_ANIMATED_GLTF_ASSETS
} from "./threejs-compatibility/AnimationDiagnostics.js";
export type { ThreeCompatAnimatedAssetDiagnostic } from "./threejs-compatibility/AnimationDiagnostics.js";
export * from "./MD2Character.js";

// Aura3D 6.4.0 — Procedural IK, Foot-Lock, VRM 1.0 SpringBones, Creature Gait, Transform Locomotion, Active Ragdoll, Motion Matching & ARKit-52 FaceRig
export * from "./ProceduralIkRig.js";
export * from "./TerrainFootLock.js";
export * from "./VrmSpringBoneSystem.js";
export * from "./ProceduralCreatureGait.js";
export * from "./ActiveRagdollDriver.js";
export * from "./MotionMatching.js";
export * from "./ArkitFaceRig.js";
