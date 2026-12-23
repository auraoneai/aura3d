/**
 * What `@aura3d/assets` needs from this package at run time: clips, tracks, mixers, skeletons, foot IK and the pose lane.
 *
 * The package root also loads motion matching, facial rigs, procedural gaits and the rest. An app that imports both
 * `@aura3d/engine`, which ships its own copy, and `@aura3d/assets` made its bundler parse all of that twice. These are
 * the same modules the root and `./lanes` re-export. Keep it to what `@aura3d/assets` imports.
 */
export { AnimationAction } from "./AnimationAction";
export { AnimationClip } from "./AnimationClip";
export { AnimationLayer } from "./AnimationLayer";
export { AnimationMixer } from "./AnimationMixer";
export { AnimationTrack, BooleanKeyframeTrack, ColorKeyframeTrack, NumberKeyframeTrack, QuaternionKeyframeTrack, StringKeyframeTrack, VectorKeyframeTrack } from "./AnimationTrack";
export { createFootIkRig } from "./FootIk";
export { solveTwoBoneIk } from "./IK";
export { normalizeQuat, slerpQuat } from "./Keyframe";
export { consumeRootMotion, extractRootMotion } from "./RootMotion";
export { Skeleton } from "./Skeleton";
export { compileClip } from "./pose/CompiledClip";
export { createPoseBuffer } from "./pose/PoseBuffer";
export { PoseMixer } from "./pose/PoseMixer";
export { bakeRetargetedClipMap, decompileCompiledClip } from "./pose/Retarget";
export { AURA3D_RETARGET_ENGINE_VERSION, readRetargetCache, retargetCacheKey, retargetClipsHash, retargetSkeletonHash, writeRetargetCache } from "./pose/RetargetCache";
export { bakeClipsInWorker, createRetargetWorker } from "./pose/RetargetWorker";
export { bindSkeleton } from "./pose/SkeletonBinding";
export { makeClipAdditive } from "./pose/makeClipAdditive";
