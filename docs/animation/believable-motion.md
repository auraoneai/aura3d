# Believable motion

These runtimes make character motion read as weighted and grounded instead of floaty. They are in `@aura3d/engine/animation` (source `packages/animation`). They are deterministic for a fixed `dt` and do not depend on a renderer or physics engine. Back to [docs/animation/README.md](README.md).

## 1. Inertialized transitions

A replacement for the linear cross-fade. The source clip's weight decays on a critically damped curve (zero initial slope, so momentum carries through) instead of a straight ramp. It is a pure function of elapsed time.

```ts
import { createInertializer, fighterInertializedWeights } from "@aura3d/engine/animation";

// Weight domain: source -> destination blend weights.
const blend = fighterInertializedWeights("idle", "walk", 0.05, 0.2);

// Pose domain: decay the captured pose offset on top of the destination pose.
const transition = createInertializer({ halfLife: 0.12 });
transition.recordTransition({ "hips.y": 1.0 }, { "hips.y": 0.9 });
const pose = transition.sampleInertialized(0.05);
```

`AnimationMixer.inertialCrossFade(from, to, halfLife)`, `AnimationStateMachine.stateBlend()` and the `LocomotionKit` transition sample all use it. `fighterCrossfadeWeights` keeps the linear blend as an explicit fallback. For full-skeleton pose blending use `InertializationBlender` or the root `animation.inertialization(actor, options)` handle.

## 2. Foot IK and foot lock

`createFootIkRig` runs two-bone IK per leg (built on `solveTwoBoneIk`) against a ground query, pins a planted foot to its contact point during stance, and releases it on lift, so feet stop sliding. You inject the ground query: the analytic `createHeightFieldGround`, or a physics raycaster.

```ts
import { createFootIkRig, createHeightFieldGround } from "@aura3d/engine/animation";

const rig = createFootIkRig({
  legs: [
    { side: "left", hip: [-0.1, 0.9, 0], knee: [-0.1, 0.5, 0.02], ankle: [-0.1, 0.08, 0] },
    { side: "right", hip: [0.1, 0.9, 0], knee: [0.1, 0.5, 0.02], ankle: [0.1, 0.08, 0] }
  ],
  raycaster: createHeightFieldGround(() => ({ height: 0 }))
});
const result = rig.solveFootPlacement(); // grounds the feet, holds planted feet, lowers the hips to reach
```

`createLocomotionKit` and `LocomotionController` accept a `footIkRig`. For uneven terrain with pelvis drop and foot tilt, use `createTerrainFootLockController` or the root `animation.footLock(actor, { terrain })` handle.

## 3. Spring bones

`createSpringChain` integrates a chain of particles (semi-implicit Euler, a distance constraint, optional sphere and capsule push-out) for secondary motion such as tails, antennae, hair or body sway. `createSpringChainFromPreset` starts from `SPRING_BONE_PRESETS` (`hair`, `coat`, `antenna`, `tail`). For VRM 1.0 models use `createVrmSpringBoneSystem` or `animation.springBones(actor, options)`, which can import the `VRMC_springBone` extension.

```ts
import { createSpringChain } from "@aura3d/engine/animation";

const chain = createSpringChain({ bones: [[0, 1.6, 0], [0, 1.4, -0.1], [0, 1.2, -0.2]], stiffness: 40, damping: 4 });
chain.integrate(1 / 60, { position: [0, 1.6, 0.05] }); // the tip lags behind root motion, then settles
const positions = chain.positions();
```

Tag a bone subtree with `Bone.springChain`, then use `Skeleton.springChainIndices(root)` and `Skeleton.writeSpringChainBack(indices, positions)` to bind a chain to a skeleton. On a model node, `node.animation.springBones.add(...)` does the same for a loaded GLB ([api/animation-root.md](../api/animation-root.md)).

## 4. Animation event tracks

Named lanes of markers on a clip timeline, for hitbox windows, footsteps or VFX cues. `EventTrackEditor` in `@aura3d/engine/editor-runtime` edits them.

```ts
import { createAnimationEventTracks, sampleClipEvents } from "@aura3d/engine/animation";

const tracks = createAnimationEventTracks("heavy", 0.46);
tracks.addMarker("hitbox", 0.1, { type: "hitbox", duration: 0.28 });
tracks.addMarker("footstep", 0.05, { type: "footstep" });
tracks.isActive("hitbox", 0.2); // true
const fired = sampleClipEvents({ ...tracks.toEventSource(), id: "heavy" }, { from: 0, to: 0.2 });
```

## 5. Morph targets and visemes

`createMorphTargetPlan` in `@aura3d/rendering` picks a uniform path for small morph sets, a texture-backed path for large facial blendshape rigs, or a CPU fallback, and packs position and normal deltas so lighting follows the deformation. The glTF loader exposes every morph target and `mesh.extras.targetNames`. On a model node, set weights by name:

```ts
import { sampleVisemeTrack } from "@aura3d/engine";

declare const face: { morphInfluence?(name: string, weight?: number): unknown; setMorphTargets?(w: Record<string, number>): unknown };
declare const visemes: Parameters<typeof sampleVisemeTrack>[0];

face.morphInfluence?.("jawOpen", 0.8);
face.setMorphTargets?.({ ...sampleVisemeTrack(visemes, 1.25, "host").blendshapeWeights });
```

For ARKit-52 faces (Live Link Face, VMC, VRM expressions, Oculus visemes) use `ArkitFaceRigController` or `animation.faceRig(actor, options)`. Viseme timing from AuraVoice is covered in [api/auravoice-bridge.md](../api/auravoice-bridge.md).

## 6. Skinning joint limit

WebGPU skinning carries a 96-joint palette (`MAX_WEBGPU_SKINNING_JOINTS` in `@aura3d/rendering`), the same size as the WebGL2 path.

## Where they are used

The glTF animation runtime (`packages/assets/src/GLTFAnimationRuntime.ts`) builds a `createFootIkRig` for imported characters, the node `springBones.add` API runs on `createSpringChain`, and the `animation-studio` scene player grounds feet with `createFootIkRig`. Capability boundaries are listed in [docs/project/status/known-limits.md](../project/status/known-limits.md).
