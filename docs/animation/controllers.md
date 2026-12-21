# Animation controllers: which one to use

Aura3D ships two `AnimationController` classes. They are separate implementations: the engine controller is not a subclass or wrapper of the package one. It reuses the package's clip registry and state-machine types and adds runtime-node binding.

## `@aura3d/engine/animation`: package `AnimationController`

Use it for headless, logic-level animation: a clip registry, weighted clip blending, cross-fades, pose capture, clip events, and `bindAnimationTimelineAction` (maps a named action such as `speak`, `walk` or `gesture` to a bound clip at a timeline time). It does not bind to scene nodes. Use it in tests, tools and code that samples poses without a renderer.

```ts
import { AnimationController, createAnimationClipRegistry } from "@aura3d/engine/animation";
```

## `@aura3d/engine`: `createAnimationController`

Use it in a running app. It adds runtime-node binding (`bindRuntimeNode`), layer metadata (`registerLayerMetadata`), clip registration from typed GLB metadata (`registerEmbeddedGLBClips`, or `clipRegistry: assets.hero` in the options), required-clip and required-bone diagnostics, and clip events through `onEvent`. It drives an on-screen skinned character when you call `update(dt)` from `app.onFrame`.

```ts
import { createAnimationController } from "@aura3d/engine";
```

See [api/animation-runtime-events.md](../api/animation-runtime-events.md) for a full example.

## The node API

For many routes you need neither controller. A `model(assets.x).runtime({ id })` node plays clips by name (`node.play("Run", { crossFade: 0.2 })`), and `node.animation` adds layers, root motion, retargeting with `addClipsFrom`, and IK. See [api/animation-root.md](../api/animation-root.md).

## Rule of thumb

- Composing or sampling animation logic, writing tests, building tools: the package controller.
- Required-clip checks, clip events into gameplay, layered state on a visible character: `createAnimationController`.
- Playing, blending and layering clips on one model: the node API.

Both controllers share the deterministic state-machine core (`AnimationStateMachine`, `AnimationStateGraph`) and the clip-map validators (`validateAnimationClipMap`, `validateAnimationStudioClipMap`).

Back to [docs/animation/README.md](README.md).
