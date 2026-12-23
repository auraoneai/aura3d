/**
 * What `@aura3d/assets` needs from this package at run time: clips, tracks, mixers, skeletons and foot IK.
 *
 * The package root also loads motion matching, facial rigs, procedural gaits and the rest. An app that imports both
 * `@aura3d/engine`, which ships its own copy, and `@aura3d/assets` made its bundler parse all of that twice. These are
 * the same modules the root re-exports. Keep it to what `@aura3d/assets` imports, and leave the pose mixer to `./lanes`: in
 * this file it would join every bundle that uses a clip.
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
