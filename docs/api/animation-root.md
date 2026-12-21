# Character animation on the root API

A typed GLB model node in `createAuraApp` carries a full animation runtime: named clips, layers with bone masks,
root motion, retargeting, IK constraints, spring bones, bone sockets and procedural pose overrides. You reach it
through the runtime-node handle (`app.nodes.require(id)`) and its `animation` member, with no import from
`@aura3d/engine/animation`. The node needs `.runtime({ id })`, and the calls work after `await app.ready()`.

Every example below is typechecked against the real root declarations in
`tests/unit/agent-api/animation-root-examples.ts`. Each capability has a remote pixel receipt under
`evidence/receipts/<capability>/<version>.json`, written by `tests/browser/animation-root-receipts.spec.ts`.

Related pages: [animation runtime, events and visemes](animation-runtime-events.md) (the `AnimationController`
for gameplay state), [humanoid motion](humanoid-motion.md) (canonical humanoid clips, import and generate),
[skinned actors](skinned-actors.md) (many independent clones of one rig), and
[rendering: animation](../rendering/animation.md).

The examples assume one scene with two models and a target marker:

```ts
import { camera, createAuraApp, defineModelAssets, lights, model, primitives, scene } from "@aura3d/engine";
import type { AuraActorAnimationApi, AuraApp } from "@aura3d/engine";

type Actor = ReturnType<AuraApp["nodes"]["require"]> & { readonly animation: AuraActorAnimationApi };
```

## The actor API at a glance

| Member | What it does |
| --- | --- |
| `node.play(clip, { loop, rootMotion, ... })` | Play a named clip on the base layer. |
| `animation.crossFadeTo(clip, seconds, { transition })` | Cross-fade the base layer; `transition: "inertialize"` uses an inertialized blend instead of a linear one. |
| `animation.playLayer(layer, clip, options)` / `stopLayer(layer, fadeOut)` | Masked or additive layers over the base clip. |
| `animation.addClipsFrom(source, options)` | Retarget-bake another skeleton's clips onto this rig. |
| `animation.ik.add(spec)` / `ik.clear()` | Constraints of kind `"two-bone"`, `"look-at"`, `"ccd"` or `"foot-ik"`, solved after the clip pose each frame. |
| `animation.springBones.add(spec)` / `springBones.clear()` | Secondary-motion spring chains. |
| `animation.pose.setLocalRotation(bone, quat)` / `pose.clear(bone?)` | Procedural per-bone overrides, applied last before skinning. |
| `animation.socket(bone)` | Live `worldMatrix()` and load-time `bindWorldMatrix()` of a bone. |
| `animation.attach({ socket, target, position?, rotation?, scale? })` | Pin a root-level node to a bone every frame; returns a disposer. |
| `animation.resolveAnimationClips()` / `animationState()` | Clip infos (duration, channels) and the live state, including `activeActions` with their `layer`. |
| `node.setAnimationPose({ bones, mode })`, `node.setMorphTargets(weights)`, `node.morphInfluence(name, weight?)` | Pose and morph state on the handle itself. `mode: "overlay"` writes only the named bones over the running clip; `"replace"` (the default) owns the whole rig. |

## Layers

`playLayer(layer, clip, { weight, fadeIn, mask, blendMode, speed })` plays a clip on a named layer over the base clip.
`mask` takes `{ humanoid: "upper-body" | "lower-body" | "head" | "arms" }` or explicit `include` / `exclude` bone names.
`blendMode: "additive"` adds the clip over the base instead of overriding it. `stopLayer(layer, fadeOut)` removes it.

```ts
export async function layers(): Promise<void> {
  const app = await mount();
  const hero = app.nodes.require("hero") as Actor;
  hero.play("Idle", { loop: true });
  // Run drives only the upper body; the legs keep playing Idle underneath.
  hero.animation.playLayer("upper", "Run", { weight: 1, mask: { humanoid: "upper-body" } });
  // Later: fade the layer out over a quarter second.
  hero.animation.stopLayer("upper", 0.25);
}
```

## Root motion

`play(clip, { rootMotion })` takes `{ mode: "apply" | "extract-only", bone?, axes? }`. `apply` integrates the root bone's
travel into the node transform (and yaw when `"yaw"` is in `axes`) and keeps the hips pinned in the pose;
`extract-only` reports it without moving the node. Leaving `rootMotion` out plays the clip in its authored space.

```ts
export async function rootMotion(): Promise<void> {
  const app = await mount();
  const hero = app.nodes.require("hero") as Actor;
  // "apply" moves the node by the clip's authored travel and pins the hips; "extract-only"
  // leaves the node where it is and only reports the travel.
  hero.play("Run", { loop: true, rootMotion: { mode: "apply", bone: "mixamorig:Hips", axes: ["x", "z"] } });
}
```

## Retargeting

`node.animation.addClipsFrom(source, options?)` bakes another skeleton's clips onto this node's skeleton and registers
them by name. `source` is the source model node (its handle or id), a `{ skeleton, clips }` pair, or another actor's
animation runtime. Without `options.map` both humanoid rigs are inferred from bone names; `hipsScale` defaults to
`"leg-length"`. It rejects with `ANIMATION_RETARGET_SOURCE_NOT_LOADED` if the source node has not loaded.
Registered names are the source clip names, so a source clip with the same name as a target clip replaces it.

```ts
export async function retargeting(): Promise<readonly string[]> {
  const app = await mount();
  const hero = app.nodes.require("hero") as Actor;
  const bot = app.nodes.require("bot") as Actor;
  await app.ready();
  hero.play("Idle", { loop: true });
  bot.play("Idle", { loop: true });
  // Bake the hero's clips onto the bot's skeleton (bone names are inferred for both rigs).
  const baked = await bot.animation.addClipsFrom(hero);
  bot.play("Run", { loop: true });
  return baked;
}
```

For build-time retargeting into a new GLB (BVH, FBX, GLB or HY-Motion sources), use `aura3d animation import`; see
[humanoid motion](humanoid-motion.md).

## Two-bone IK

`node.animation.ik.add({ kind: "two-bone", root, mid, tip, target, pole?, weight?, allowStretch? })` solves a limb so
`tip` reaches `target` (a world point, a node id or name, or `{ socket: bone }`) after the clip pose each frame.
It returns a disposer; `ik.clear()` removes every constraint on the node.

```ts
export async function twoBoneIk(): Promise<() => void> {
  const app = await mount();
  const hero = app.nodes.require("hero") as Actor;
  hero.play("Idle", { loop: true });
  app.nodes.require("reach").setPosition(0.3, 1.5, 0.6);
  // The right hand follows the "reach" node until the returned disposer runs.
  return hero.animation.ik.add({
    kind: "two-bone",
    root: "mixamorig:RightArm",
    mid: "mixamorig:RightForeArm",
    tip: "mixamorig:RightHand",
    target: "reach",
    pole: "auto"
  });
}
```

The same `ik.add` accepts the other constraint kinds, each taking the target forms above:

- `{ kind: "look-at", bones: [{ bone, weight }], forwardAxis?, yawLimitDeg?, pitchLimitDeg?, eyes?, halfLife?, target }`
  aims a weighted spine/neck/head chain at a target within yaw and pitch caps.
- `{ kind: "ccd", chain: [rootToTip...], iterations?, tolerance?, coneLimitDeg?, weight?, target }` runs cyclic
  coordinate descent over an arbitrary joint chain (tails, tentacles, multi-joint arms).
- `{ kind: "foot-ik", legs: [{ root, mid, tip, ankleHeight? }], ground, pelvis?, maxPelvisDrop?, ... }` plants feet
  on a ground query and drops the pelvis to reach.

## What the receipts prove, and what they do not

The current receipts are remote real-GPU runs (NVIDIA T4, ANGLE Vulkan WebGL2) on the Soldier and RobotExpressive GLBs
from the three.js examples, with PNG frames, their hashes and the measured values the spec asserted on. They prove the
four calls above change the rendered pose as described. They do not prove retargeting for arbitrary rigs (only rigs whose bones infer to a humanoid map, or an explicit
`map`), whole-body IK solving beyond the constraint kinds listed, or any speed claim. Look-at, CCD and foot-IK
constraints have unit coverage but no receipt on this page. See [claims-and-boundaries](../agents/claims-and-boundaries.md).
