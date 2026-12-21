# Animation

> In three.js you build an `AnimationMixer` and a clip action for each clip. In Aura3D a typed GLB node plays clips by name and cross-fades with one call: `app.nodes.require("robot").play("Run", { crossFade: 0.2 })`. Named play, pause, loop, seek and cross-fade are checked in rendered pixels ([`docs/rendering/animation.md`](../rendering/animation.md)).

Aura3D animation covers keyframe clips, mixers and layers, skeletons and skinning, morph targets and visemes, root motion, retargeting, IK, procedural and secondary motion, and the prompt-to-episode pipeline. The entry doc for all of it is [docs/animation/README.md](../animation/README.md).

## Code

- `packages/animation/src/` — the runtime primitives (`@aura3d/engine/animation`, also published as `@aura3d/animation`).
- `packages/engine/src/agent-api/AnimationController.ts` — the app-level controller behind `createAnimationController`.
- `packages/engine/src/agent-api/app/actorAnimationHandle.ts` — the `animation` API on a model node (layers, root motion, `addClipsFrom`, IK, sockets).
- `packages/engine/src/agent-api/nodes/animation.ts` — the root `animation` namespace (prompt-animation contracts plus `ik`, `footLock`, `springBones`, `proceduralGait`, `activeRagdoll`, `transformLocomotion`, `motionMatching`, `inertialization`, `faceRig`).
- `packages/assets/src/GLTFAnimationRuntime.ts` — glTF clip import.
- `tests/unit/animation/`, `tests/browser/animation-root-receipts.spec.ts`.

## Runtime Shape

- In an app, put a typed GLB in the scene with `model(assets.x).runtime({ id })`, then drive it through `app.nodes.require(id)`: `play`, `node.animation.playLayer`, `addClipsFrom`, `ik.add`, `attach`. See [api/animation-root.md](../api/animation-root.md).
- For clip registries, required-clip checks, clip events and layered state, use `createAnimationController` from `@aura3d/engine`. See [api/animation-runtime-events.md](../api/animation-runtime-events.md).
- For headless logic, tools and tests, use `@aura3d/engine/animation` directly: `AnimationMixer`, `AnimationStateMachine`, `createInertializer`, `createFootIkRig`, `retargetClip`. See [packages/animation/README.md](../../packages/animation/README.md).
- To bring motion onto a rig, use `aura3d animation import` (BVH, FBX, GLB or HY-Motion `motion.json`) or `aura3d animation generate` (text-to-motion on fal.ai). See [api/humanoid-motion.md](../api/humanoid-motion.md).

## AI Scene Usage

Agents read clip, bone and morph names from `assets inspect --animation --skeleton --morphs` or the generated `src/aura-assets.ts`, never by guessing. For episodes, the `animation-studio` template gives the agent a validated Scene-Tool CLI (`aura3d animation scene <verb>`) instead of free-form code. Requests the runtime cannot meet, such as a facial rig on a model without blendshapes, stay visible as diagnostics or explicit fallbacks (primitive mouth cards).

## Boundary

The runtime primitives are in `@aura3d/engine/animation`. The app API (node `play`, `node.animation`, `createAnimationController`, visemes, shot playback) is on the `@aura3d/engine` root. glTF clip import is in `@aura3d/engine/assets`. Video rendering, compositing and upload live in the `animation-studio` template scripts and `@aura3d/engine/media-node`, not in the runtime.

## Current Limits

- `node.animation.addClipsFrom` retargets between humanoid rigs whose bone names infer to a humanoid map, or that are given an explicit `map`. The package-level `retargetClip` / `retargetPose` work between any two skeletons; unlisted bones match by name, and `names` or `getBoneName` maps the rest.
- Each rig, clip set and blendshape layout needs its own rendered evidence before a claim. Metadata alone does not prove visible deformation ([runtime-support.md](../animation/runtime-support.md)).
- Hair, tails and coats are secondary motion through spring chains (`SPRING_BONE_PRESETS`, VRM spring bones). Cloth simulation is a separate effect (`effects.cloth`), not part of the animation runtime.
- Authoring is through building blocks, not a full DCC tool: the `@aura3d/engine/editor-runtime` timeline, keyframe, curve and event-track editors ([timeline-editor-integration.md](../animation/timeline-editor-integration.md)) and the `animation-studio` web app. There is no rigging or weight-painting tool.
- Unity Mecanim, Unity Animation Rigging and Unreal Control Rig parity is not a goal.

See [docs/project/status/known-limits.md](../project/status/known-limits.md) for the project-wide list.
