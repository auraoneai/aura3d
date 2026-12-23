# @aura3d/animation

The animation runtime of Aura3D: deterministic keyframe tracks and clips, mixers and layers, skeletons and skinning palettes, blend trees and state machines, root motion, retargeting, IK, procedural motion, motion matching and face rigs. It has no renderer dependency, so it runs in tests, tools and workers as well as in an app.

Apps import it from the engine: `@aura3d/engine/animation` re-exports this package unchanged. `@aura3d/animation` is also published on its own, with `./pose` and `./contracts` subpaths (`createPoseMixer`, `AuraPose`) and `./asset-runtime`, the part `@aura3d/assets` needs to play glTF clips.

```ts
import { AnimationClip, AnimationMixer, AnimationTrack } from "@aura3d/engine/animation";

const door = { name: "door", angle: 0 };
const open = new AnimationClip({
  name: "open",
  tracks: [new AnimationTrack({ target: "door.angle", valueType: "scalar", keyframes: [{ time: 0, value: 0 }, { time: 1, value: 90 }] })]
});
const mixer = new AnimationMixer(undefined, { root: door });
mixer.clipAction(open).play();
mixer.update(0.5); // door.angle is now mid-way
```

For a GLB character in a running app you usually do not touch this package directly: `model(assets.hero)` nodes play clips by name and expose layers, root motion, retargeting and IK on the root API. See [docs/api/animation-root.md](../../docs/api/animation-root.md).

## What it exports

| Area | Main exports |
| --- | --- |
| Tracks and clips | `AnimationTrack`, `BezierKeyframeTrack`, `NumberKeyframeTrack` and the typed track classes, `AnimationClip`, `AnimationClipCreator`, `AnimationUtils` (`subclip`, `makeClipAdditive`, `optimize`), track editing (`trimTrack`, `shiftTrack`, `scaleTrack`), interpolants (`InterpolationModes`, `sampleTimedBezier`), morph sequence clips (`createClipsFromMorphTargetSequences`) |
| Playback | `AnimationMixer`, `AnimationAction` (fades, cross-fades, loop modes, weights, additive blending), `AnimationLayer`, `AnimationObjectGroup`, `PropertyBinding`, `SceneAnimationBridge`, `ECSAnimationBridge` |
| Events | `AnimationEventDispatcher`, `createAnimationEventTracks` (named marker lanes such as hitbox windows and footsteps), `sampleClipEvents`, `collectAnimationEvents` |
| Controllers and graphs | `AnimationController`, `createAnimationClipRegistry`, `validateAnimationClipMap`, `BlendTree1D`, `BlendTree2D`, `AnimationStateMachine`, `AnimationStateGraph`, `createLocomotionKit`, `LocomotionController`, `createPerformanceStateGraph` |
| Transitions | `createInertializer`, `InertializationBlender`, `BlendStack`, `fighterInertializedWeights` |
| Skeletons and skinning | `Bone`, `Skeleton`, `NodeSkeleton`, `buildSkinningPalette`, `SkeletonUtils`, `cloneSkinnedHierarchy` |
| Root motion | `extractRootMotion`, `applyRootMotion`, `consumeRootMotion`, `createRootMotionWalkClip`, `measureRootMotionLoopClosure` |
| Retargeting and humanoids | `retargetClip`, `retargetPose`, `createHumanoidRetargetingMap`, `inferHumanoidRig`, `analyzeHumanoidRig`, `gradeRig`, `createStandardHumanoidClipRegistry` |
| Humanoid motion import | `smplMotionToClip`, `isHyMotionDict`, `skeletalMotionToFrames`, `mapHumanoid`, `createHumanoidDriver`, `bakeHumanoidFramesToGltf`, `createHumanoidAnimator`, `mirrorHumanoidPose`, `blendHumanoidPoses`, `layerHumanoidPose` ([docs/api/humanoid-motion.md](../../docs/api/humanoid-motion.md)) |
| IK | `solveTwoBoneIk`, `CcdIkSolver` (hinge and Euler limits), `createProceduralIkRig` (`two-bone`, `fabrik`, `ccd`, `hybrid-ccd-fabrik`, `closed-chain-dls`), `createFootIkRig`, `createHeightFieldGround`, `createTerrainFootLockController` |
| Secondary and procedural motion | `createSpringChain`, `createSpringChainFromPreset`, `createVrmSpringBoneSystem` (VRM 1.0 spring bones), `createProceduralGaitController` (quadruped, tripod, tetrapod, biped mech), `createTransformLocomotionController` (run, drift, climb, glide, fly), `createActiveRagdollDriver` |
| Motion matching | `MotionMatchingDatabase`, `MotionMatcher`, `predictCharacterTrajectory` |
| Face | `ArkitFaceRigController`, `ARKIT_52_BLENDSHAPES`, `mapArkitToVrm`, `mapArkitToOculusVisemes`, `OCULUS_15_VISEMES`, Live Link Face and VMC packet codecs, `OneEuroFilter` |
| Quality | `summarizeAnimationMotion`, `AnimationMotionQualityTracker`, `measureLocomotionStances`, `detectHumanoidKeyFlips` |
| three.js-shaped adapters | `AnimationMixerThreeCompat`, `AnimationClipThreeCompat`, `SkinnedMeshThreeCompat`, `MorphTargetMixerThreeCompat`, `MD2Character` |

The root `animation` namespace of `@aura3d/engine` wraps several of these for an actor: `animation.ik`, `animation.footLock`, `animation.springBones`, `animation.proceduralGait`, `animation.activeRagdoll`, `animation.transformLocomotion`, `animation.motionMatching`, `animation.inertialization` and `animation.faceRig`.

## Related

- [docs/animation/README.md](../../docs/animation/README.md): entry doc for animation and the broadcast factory.
- [docs/animation/controllers.md](../../docs/animation/controllers.md): this package's `AnimationController` versus the engine's `createAnimationController`.
- [docs/animation/believable-motion.md](../../docs/animation/believable-motion.md): transitions, foot IK, spring bones, event tracks.
- [docs/animation/runtime-support.md](../../docs/animation/runtime-support.md): supported runtime features and evidence rules.
- `@aura3d/engine/audio` for clip-synced sound, `@aura3d/engine/assets` for glTF clip import.

## Verification

Unit tests live in `tests/unit/animation/`. Browser pixel proof for root-app playback is in `tests/browser/animation-root-receipts.spec.ts` and the specs listed in [docs/rendering/animation.md](../../docs/rendering/animation.md).
