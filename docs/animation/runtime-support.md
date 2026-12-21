# Animation runtime support

What the animation runtime supports, which layer provides it, and what evidence a public claim needs. Back to [docs/animation/README.md](README.md).

Three layers are involved, and each proves something different:

- `@aura3d/engine/animation` (source `packages/animation`): tracks, clips, mixers, skeletons, IK, retargeting and procedural motion. Pure data and math.
- The `@aura3d/engine` root: `model(...)` nodes, `node.animation`, `createAnimationController`, morph targets and visemes. This is what an app uses.
- The renderer (`@aura3d/rendering`): skinning palettes, morph-target upload, and the pixels that prove deformation.

## Root pattern

Agent-authored routes use the public root surface:

```ts
import { createAnimationController, createAuraApp, game, lights, model, scene, type AuraAssetRef } from "@aura3d/engine";
declare const assets: { character: AuraAssetRef<"model"> };

const app = createAuraApp("#app", {
  scene: scene()
    .add(model(assets.character).runtime(game.runtimeNode("character")))
    .add(lights.studio())
});

const node = app.nodes.require("character");

const animation = createAnimationController({
  clipRegistry: assets.character,
  requiredClips: ["Idle", "Run"],
  suppressRootMotion: true
});

animation.bindRuntimeNode(node, { id: "character-animation", defaultClipId: "Idle" });

app.onFrame(({ dt }) => {
  animation.update(dt);
});
```

Clip, skeleton and morph names must come from the generated typed asset metadata, `aura.assets.json`, `aura3d animation inspect-clips`, or `assets inspect --animation --skeleton --morphs`. Do not guess names.

## Controller capabilities

`createAnimationController` supports:

- named clip registration, including clips from typed GLB metadata;
- play, stop, pause, resume, restart, scrub, speed, loop, weight and cross-fade;
- layer metadata such as base, locomotion, upper-body and attack roles;
- clip-local event sampling with `onEvent(...)`;
- pose capture and diagnostics for missing clips, skeleton metadata, bones and tracks;
- runtime-node binding through `bindRuntimeNode(...)`;
- pose and morph state on the node through `setAnimationPose(...)`, `setMorphTarget(...)` and `setMorphTargets(...)`.

## Node pose composition and bone attachments

These are on a model node handle and need the default-on `A3D_QR_ANIMATION` flag. On a node whose model has not loaded they do nothing.

- **Overlay poses.** `node.setAnimationPose({ bones, mode: "overlay" })` evaluates the node's clip first, then writes only the named bones on top, every frame. A pose without `mode` (or with `mode: "replace"`) owns the whole rig and pauses the clip. Use overlay to hold an upper-body pose (arm IK, a grip) over a run or idle clip.
- **Bone attachments.** `node.animation.attach({ socket, target, position?, rotation?, scale? })` returns a disposer. Each frame the renderer composes `modelMatrix × boneWorld × offset` from the current bone matrix and writes it onto the target node, so a prop stays rigid in the hand through fast swings. The target must be a root-level node, and the route must stop setting its transform while attached.
- **Bind-pose sockets.** `node.animation.socket(bone)` exposes `worldMatrix()` and `bindWorldMatrix()`, the bone's world matrix frozen at load. Rigs whose bind rotations are not identity need it to derive bind directions at runtime.

Covered by `tests/unit/agent-api/production-actor-dispatch.test.ts`, `tests/unit/agent-api/actor-bone-attach.test.ts`, and the routes `apps/showcase-aura-hoops-3d`, `apps/showcase-aura-diamond-3d` and `apps/showcase-aura-links-3d`.

Layers, root motion, `addClipsFrom` retargeting and IK on the node are documented in [api/animation-root.md](../api/animation-root.md).

## Renderer-backed boundary

Controller state and node metadata do not prove that a mesh visibly deforms. A claim that a route renders skinned animation, morph targets, viseme blendshapes, retargeted clips or IK needs browser evidence:

- a route importing only public `@aura3d/engine` entries;
- typed GLB provenance and inspection output;
- controller snapshots that show the intended clip or morph state;
- screenshot or video frame pairs at deterministic times;
- pixel change in the character or face region, not only camera movement, HUD updates, whole-model translation or full-frame shake;
- route-health JSON that records the renderer backend and any fallback.

If a named clip exists only as metadata or a pose-baked fallback, label it a source-level fallback until rendered pixels prove deformation.

Named root evidence: `tests/browser/createAuraApp-animation-bridge-contract.spec.ts` (a typed skinned GLB pose change), `tests/browser/createAuraApp-morph-targets.spec.ts` (a typed morph-target asset), and `tests/browser/animation-root-receipts.spec.ts` (layers, root motion, retargeting, IK). These proofs are specific to their assets and routes; they do not establish compatibility with arbitrary rigs or blendshape layouts.

## Package-level helpers for evidence

`@aura3d/engine/animation` and `@aura3d/rendering` include helpers that feed evidence but do not replace screenshots:

- `summarizeAnimationAnimationMotion(...)` rejects static source samples.
- `analyzeAnimationHumanoidRetargeting(...)` reports rig metadata gaps.
- `analyzeRgbaFrameMotionRegions(...)` (`@aura3d/rendering`, also on `@aura3d/engine/renderer`) flags global-only motion in captured frames.

## Package Runtime Contract

At the package level, clip-registry tracks (`AnimationClipRegistry`, used by the controllers) carry scalar, vector2, vector3, quaternion, object values, and numeric arrays, and `AnimationTrack` value types are `scalar`, `vector3`, `quaternion`, `color`, `number-array`, `boolean` and `string`. Controllers support play, pause, stop, scrubbing, playback speed, looping, weights, crossfades, and deterministic state transitions. Skeleton helpers produce renderer-facing joint matrices, and scene and ECS animation bridges (`SceneAnimationBridge`, `ECSAnimationBridge`) write sampled values into scene nodes and ECS components. These statements do not upgrade the renderer-backed boundary above.

## Evidence checklist

For a release-facing animation claim, archive:

- `assets add` / `assets resolve` / `assets inspect` output with license and provenance;
- the generated typed asset metadata;
- diagnostics for required clips, bones, events and morph targets;
- a deterministic `app.step(dt)` reproduction;
- browser screenshots or video frames with hashes;
- pixel-delta or motion-region analysis;
- route-health JSON naming the backend and fallback state.

A character stuck in T-pose, bind pose or its first frame is a failed binding until evidence shows clip sampling, skeleton binding, palette updates and visible mesh deformation. Primitive mouth cards and transform-only animation are valid fallbacks, but they must not be labeled as GLB blendshape or skeletal animation.

## Current Limits

- Retargeting is future work for arbitrary rigs: automatic retargeting covers humanoid rigs whose bones infer to a humanoid map, or rigs given an explicit map. A rig profile format must document mappings, rest pose, scale, and constraints before broader interoperability can be claimed.
- Timeline authoring is future work as a complete DCC-style workflow. The `@aura3d/engine/editor-runtime` timeline, keyframe and curve editors and the `animation-studio` web app are the current authoring surfaces.
- The current stack is not a production character-animation toolchain in the DCC sense: there is no rigging or weight-painting tool.
- Browser evidence using at least two real externally authored skinned glTF characters is required before widening the public retargeting claim.
