# Animation controller, clip events and viseme sync

`AnimationController` (created with `createAnimationController` from `@aura3d/engine`) is the gameplay-facing animation
state machine: named clips with layers, play/restart/cross-fade, clip-local events, pose capture, diagnostics, and
binding to a runtime node so the node plays what the controller decides. This page covers that controller, routing
clip events into gameplay, driving visemes from AuraVoice timing data, and deterministic tests with `app.step(dt)`.

Related pages:

- [Animation on the root API](animation-root.md): layers, root motion, retargeting and IK on the node's `animation` member.
- [Humanoid motion](humanoid-motion.md): canonical humanoid clips, `aura3d animation import` and `animation generate`.
- [AuraVoice bridge](auravoice-bridge.md) and [prompt animation](prompt-animation.md): the timing data visemes come from.
- [Game runtime](game-runtime.md): input, combat and evidence.

## Get real clip, bone and morph names first

Clip, bone and morph names come from the asset. Admit the character, then inspect it:

```bash
npx @aura3d/cli@latest assets resolve "stylized humanoid fighter with idle run punch clips" --name fighter --profile fighting-character
npx @aura3d/cli@latest assets inspect ./public/aura-assets/fighter.glb --animation --skeleton --morphs --license
npx @aura3d/cli@latest assets validate-animation --clips Idle,Run,LightPunch --map idle=Idle,run=Run,attack=LightPunch --require idle,run --require-rig
```

`assets inspect` lists the clips, skin joints and morph target names; `assets validate-animation` fails when a required
action has no clip. Use the generated `assets` object from `./aura-assets`; never a raw GLB URL, a string model id,
`three` or `GLTFLoader`.

## Runtime node setup

Mark every model the controller, gameplay or tools need to change with `.runtime(game.runtimeNode("id"))`. The handle
from `app.nodes.require(id)` carries the animation surface:

- `play(clip, options)`, `setAnimation(spec)`, `setAnimationBinding(binding)`;
- `setAnimationPose(pose, metadata?)` and `animationPose()`; a pose with `mode: "overlay"` writes only its bones over
  the running clip;
- `setMorphTarget(name, weight)`, `setMorphTargets(weights)`, `morphTargets()`, `morphInfluence(name, weight?)`;
- `snapshot()` for diagnostics;
- on model nodes, `animation` (layers, IK, sockets, retargeting: see [animation-root](animation-root.md)).

```ts
import { createAnimationController, createAuraApp, game, lights, model, scene } from "@aura3d/engine";
import { assets } from "./aura-assets";

const app = createAuraApp("#app", {
  scene: scene()
    .add(model(assets.fighter).position(-1.2, 0, 0).runtime(game.runtimeNode("player", { tags: ["fighter"] })))
    .add(lights.studio())
});
const player = app.nodes.require("player");
```

## Create and bind a controller

`createAnimationController(options)` takes `clipRegistry` (the typed asset, which carries its embedded GLB clips),
`requiredClips`, `requiredBones`, `layers` (`{ id, role, bodyMask, bones, excludedBones, additive, priority,
restartFromFrameZero }`), `suppressRootMotion`, `rootMotion`, `retarget`, `poseBakedFallback` and `defaultLayer`. Clips
can also be registered explicitly with `registerClip(definition)` / `registerClips(list)`.

```ts
const animation = createAnimationController({
  id: "player-animation",
  clipRegistry: assets.fighter,
  requiredClips: ["Idle", "Run", "LightPunch"],
  requiredBones: ["Hips", "Spine", "Head"],
  suppressRootMotion: true,
  layers: [
    { id: "base", role: "locomotion", bodyMask: "full-body" },
    { id: "upper-body", role: "attack", bodyMask: "upper-body", restartFromFrameZero: true }
  ]
});

animation.bindRuntimeNode(player, { id: "player-animation-binding", defaultClipId: "Idle" });

const issues = animation.diagnostics({ requireSkeleton: true });
if (issues.some((issue) => issue.severity === "error")) {
  throw new Error(issues.map((issue) => issue.message).join("\n"));
}

animation.play("Idle", { loop: "loop", layer: "base" });
app.onFrame(({ dt }) => {
  animation.update(dt);
});
```

Controller methods: `play`, `pause`, `resume`, `restart`, `stop({ fadeOut })`, `crossFade(clip, seconds, options)`,
`setLayerWeight`, `setWeight`, `update(dt)`, `scrub`, `capturePose`, `state`, `snapshot`, `diagnostics`,
`retargetDiagnostics`, `clipIds`, `listClips`, `requireClip`, `registerLayerMetadata`, `registerEmbeddedGLBClips`,
`unbindRuntimeNode`, `onEvent`, `on` and `dispose`. `bindRuntimeNode` mirrors the active clip, local time, speed, loop
state, layer metadata and event source onto the node.

## Input-driven blending and restart

Drive animation from the same input controller as gameplay, and call `input.update(dt)` before reading it:

```ts
const input = app.input({
  actions: { left: ["KeyA", "ArrowLeft"], right: ["KeyD", "ArrowRight"], light: ["KeyJ"] },
  axes: { moveX: { negative: "left", positive: "right" } },
  bufferMs: 140,
  touch: true
});

app.onFrame(({ dt }) => {
  input.update(dt);
  const moving = Math.abs(input.axis("moveX")) > 0.05;
  animation.crossFade(moving ? "Run" : "Idle", 0.12, { layer: "base", restart: false });

  if (input.buffered("light", 140)) {
    animation.crossFade("LightPunch", 0.06, {
      layer: "upper-body",
      restart: true,
      restartFromFrameZero: true,
      attack: true
    });
  }
  animation.update(dt);
});
```

## Clip events to gameplay

Author events on the source clip timeline. Use the event `name` for gameplay meaning and `type` for broad filtering;
`onEvent(filter, listener)` matches a name, a type or a tag.

```ts
animation.registerClip({
  id: "LightPunch",
  duration: 0.42,
  layer: "upper-body",
  restartFromFrameZero: true,
  events: [
    { name: "hitbox.open", type: "hitbox", time: 0.11, payload: { moveId: "player-light", damage: 7 } },
    { name: "hitbox.close", type: "hitbox", time: 0.19 },
    { name: "sfx.punch", type: "sfx", time: 0.1 },
    { name: "camera.impulse", type: "camera", time: 0.15 }
  ]
});
```

Route events into public systems. `game.combatWorld()` resolves attacks with active-frame windows through
`beginAttack(attackerId, move)`:

```ts
const combat = game.combatWorld();

animation.onEvent("hitbox.open", ({ event, source }) => {
  const payload = event.payload as { moveId?: string; damage?: number } | undefined;
  combat.beginAttack("player", {
    id: payload?.moveId ?? `${source.clipId}:hitbox`,
    damage: payload?.damage ?? 1,
    activeFrames: [0, 3],
    durationFrames: 8,
    hitStop: 0.06,
    hitStun: 0.18,
    recovery: 0.12,
    knockback: [1.8, 0.4, 0],
    hitboxes: [{ id: "event-hitbox", offset: [0.5, 0.8, 0], size: [0.45, 0.4, 0.45] }]
  });
});
```

For lower-level event lanes (hitbox windows, footsteps, VFX markers) outside the controller, see
`createAnimationEventTracks` and `sampleClipEvents` in `@aura3d/engine/animation`
([believable motion](../animation/believable-motion.md)).

## Viseme and blendshape sync

Viseme timing comes from an AuraVoice bridge package or a validated viseme track. Morph target names come from the
`assets inspect --morphs` output or an explicit map.

```ts
import {
  captionCueAtTime,
  createAuraVoiceVisemeTrack,
  createGlbBlendshapeVisemeCue,
  createPrimitiveMouthVisemeCues,
  sampleAuraVoiceBridgeAtTime
} from "@aura3d/engine";

const primitiveCues = createPrimitiveMouthVisemeCues({
  characterId: "host",
  speakerId: "host",
  lineId: "line-001",
  startTime: 0,
  endTime: 2.4
});

const visemes = createAuraVoiceVisemeTrack({
  episodeId: "animation-host-demo",
  language: "en",
  frameRate: 30,
  cues: primitiveCues.map((cue) =>
    createGlbBlendshapeVisemeCue({
      ...cue,
      blendshapeMap: { rest: "Mouth_Rest", aa: "Mouth_AA", ee: "Mouth_EE", oh: "Mouth_OH" }
    })
  )
});
```

At runtime, sample the bridge package at the frame time and write the weights to the node:

```ts
app.onFrame(({ time }) => {
  const sample = sampleAuraVoiceBridgeAtTime(bridgePackage, time, "host");
  player.setMorphTargets(sample.viseme?.blendshapeWeights ?? {});
  const caption = captionCueAtTime(captionTrack, time);
  captionElement.textContent = caption?.text ?? "";
});
```

If the GLB lacks the mapped morph targets, emit a diagnostic and fall back to primitive mouth cards; label that path as
a fallback, not GLB blendshape sync.

## Deterministic tests with `app.step(dt)`

`app.pause()` stops the frame loop; `app.step(dt)` advances runtime, input, animation and physics by an exact step.

```ts
app.pause();
input.press("KeyJ");
app.step(1 / 60);
input.release("KeyJ");
for (let i = 0; i < 12; i += 1) app.step(1 / 60);

const proof = {
  player: player.snapshot(),
  animation: animation.snapshot(),
  pose: animation.capturePose({ emitEvent: false }),
  evidence: app.evidence({ input, combat })
};
```

## Evidence

Controller snapshots and clip lists are source evidence. A visible-animation claim also needs browser frames at
deterministic times with a pixel change in the character region (not only camera, HUD or whole-model movement), plus
the renderer backend. The bounded root proofs are `tests/browser/createAuraApp-animation-bridge-contract.spec.ts` (one
typed skinned GLB pose change) and `tests/browser/createAuraApp-morph-targets.spec.ts` (one typed morph-target asset);
their reports are under `tests/reports/animation-complete/`. For an event, record clip id, event name, local time and the
gameplay side effect; for visemes, record caption id, viseme id, morph names and weights, and the drift in frames.
Claim labels: [claims-and-boundaries](../agents/claims-and-boundaries.md).
