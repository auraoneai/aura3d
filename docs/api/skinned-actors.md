# Skinned actors: cloning a rig and drawing it yourself

Most routes animate a character as a scene node (`model(assets.hero).runtime({ id })`, then
[the actor API](animation-root.md)). When a game needs many independent copies of one rigged GLB, or wants to pose
and draw a character outside the scene graph, use `cloneSkinned` and hand the clones to the app's frame with
`attachRootRenderSource`. Both are root exports of `@aura3d/engine`.

## `cloneSkinned(model, count, options?): Promise<ClonedSkinnedModel>`

`model` is a typed asset ref (`assets.hero`), an existing `TypedGLBActor`, or a resolved actor asset. Each clone is a
`TypedGLBActor` with its own scene graph, skeleton instance, animation runtime and mixer state, so posing one clone
never moves another's bones. When the asset request is reusable, clones share the parsed GLB and the uploaded textures;
the textures are freed when the last clone is disposed. `characters.clone` is the same function under the
`characters` namespace.

Options: `width` / `height` (renderer-input viewport per clone, default 512 x 512), `idPrefix`, `cloneId(index)`, and
`sharedTextures` (join an existing texture cache). The result holds `actors`, `asset`, `sharedTextures` and
`dispose()`.

A `TypedGLBActor` is posed and stepped by the caller:

- `playClip(name, time)` samples one clip at an explicit time.
- `crossFadeTo(clip, seconds)`, `playLayer(layer, clip, options)` and `stopLayer(layer, fadeOut)` start mixer
  playback; `advance(dt)` steps it once per frame.
- `applyMorphTargets(weights)` sets named morph weights; `part(name)` returns a runtime handle on a node inside the GLB.
- `collectRenderItems({ modelMatrix })` returns the items to draw this frame.

## `attachRootRenderSource(canvas, { source, onFrame? }, app?): () => void`

Adds caller-owned render items to the canvas's frame. `source.collectRenderItems()` runs each frame; the items join
the scene's item list, so they are lit, shadowed and post-processed like scene items. The call returns a detach
function. One source can be attached per canvas, or one per app when `app` is passed; attaching a second throws. On a
canvas shared by several apps, pass `app`.

```ts
import { attachRootRenderSource, cloneSkinned, type TypedGLBActor } from "@aura3d/engine";
import { assets } from "./aura-assets";

declare const canvas: HTMLCanvasElement;
declare const modelMatrix: readonly number[];

const batch = await cloneSkinned(assets.runner, 1, { width: canvas.width, height: canvas.height, idPrefix: "runner" });
const runner: TypedGLBActor = batch.actors[0]!;
runner.crossFadeTo("Run", 0.2);

const detach = attachRootRenderSource(canvas, {
  source: { collectRenderItems: () => runner.collectRenderItems({ modelMatrix }) }
});

// Each frame: runner.advance(dt). On teardown: detach(); batch.dispose();
```

`examples/saiyan-snake-way-port/world.ts` and `examples/ninja-runner-port/world.ts` use this pair for their runners.

## Boundary

Clone independence and texture sharing are covered by unit tests. Visible deformation of a given rig still needs a
character-region pixel capture, as for any animation claim ([claims-and-boundaries](../agents/claims-and-boundaries.md)).
