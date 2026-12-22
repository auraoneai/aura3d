# Rendering

Rendering in Aura3D is declarative. A scene is a list of nodes from `@aura3d/engine` (a look, models and primitives
with materials, lights, an environment or sky, effects, world systems), and `createAuraApp` compiles that list into
renderer work every frame. You never create a renderer, a render loop or a loader yourself.

## The layers

1. **Scene nodes** (`scene().add(...)`): `looks`, `material`, `lights`, `shadows`, `environments`, `sky`, `effects`,
   `world`, `weather`, `surfaces`, `instances` and the rest. The [rendering guide](../rendering/README.md) lists every
   builder with what it returns.
2. **The app** (`createAuraApp`): picks the backend (WebGL2 by default, WebGPU with `renderer: { backend: "auto" }`),
   chooses the render path for the scene, applies default visual effects by quality tier, runs the
   [runtime quality governor](../api/quality-governor.md), and exposes `app.post`, `app.lighting`, `app.diagnostics()`.
3. **The renderer** ([`@aura3d/rendering`](../../packages/rendering/README.md)): devices, shaders, materials, passes,
   shadows, post and world systems. `@aura3d/engine/renderer` re-exports its core for render targets and direct draws.

## A frame

1. The scene compiler turns nodes into render items, lights, environment and post settings.
2. Shadow maps, probes and any compute work (WebGPU) run.
3. The forward pass draws opaque then transparent items. Plain scenes draw straight into the canvas; scenes with
   post-processing, transmission or custom shaders draw into an HDR multisampled target
   ([render path](../api/parity-render-path.md)).
4. Post passes run in order (ambient occlusion, reflections, bloom, grade, custom passes), then tone mapping and output.

## Package Boundary

- Apps import `@aura3d/engine` (root namespaces and the `/renderer`, `/lighting`, `/worker`, `/shader-graph-runtime`,
  `/geometry-tools`, `/procedural`, `/sculpt`, `/scatter` subpaths). The app owns the renderer and its resources.
- `@aura3d/rendering` is the lower-level renderer package for extensions (devices, portable materials, passes). A test
  or receipt for that package proves package behaviour, not behaviour of a `createAuraApp` route.
- Public examples never import `three`, never construct a loader, and never stand in CSS or DOM for 3D effects.

## Current Limits

- WebGL2 is the default backend. WebGPU runs with `backend: "auto"` or `"webgpu"`; your own
  compute shaders and storage textures need WebGPU. Built-in features draw on both; where WebGL2 does the same work a
  slower way (GI tracing, some physics solvers), `app.diagnostics()` says so.
- Software-GL (SwiftShader) captures prove that shaders compile and draw; they are not real-GPU frame-time or
  visual-quality evidence.
- A rendering claim (materials, shadows, post, WebGPU, skinning) needs the pixel evidence listed in
  [rendering proof required](../agents/rendering-proof-required.md); an exported builder alone does not establish it.

## Where to start

- Pick a look: `looks.preset("outdoor-day")`, then judge the frame with [art direction](../agents/art-direction.md).
- Choose materials and environments with the [materials and environments skill](../../packages/aura3d-cli/skills/aura3d-materials-environments/SKILL.md).
- Measure cost with the [performance skill](../../packages/aura3d-cli/skills/aura3d-performance/SKILL.md).
- Before writing a rendering claim, read [rendering proof required](../agents/rendering-proof-required.md).

## Example

```ts
import { createAuraApp, effects, looks, material, primitives, scene } from "@aura3d/engine";

createAuraApp("#app", {
  scene: scene()
    .add(looks.preset("product-studio"))
    .add(primitives.sphere({ material: material.brushedMetal() }))
    .add(effects.bloom({ intensity: 0.25 })),
  renderer: { backend: "auto" }
});
```

## Neighbours

[Engine lifecycle](engine-lifecycle.md) · [Assets](assets.md) · [Animation](animation.md) · [Scene vs ECS](scene-vs-ecs.md)
