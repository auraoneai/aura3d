# Scene graph versus ECS

Aura3D has three ways to organize what is in a world. Pick by who draws it and how you want to write the code.

| Layer | Import | Use it for |
|---|---|---|
| Scene builder | `@aura3d/engine` (`scene()`, `model(assets.x)`, `primitives.*`, `lights.*`, `camera.*`, `group`, `instances.*`, ...) | Everything `createAuraApp` renders. Declarative nodes; tag mutable ones with `.runtime({ id })` and change them at runtime through `app.nodes`. This is the default for apps, games and templates. |
| Scene graph | `@aura3d/engine/scene` ([`@aura3d/scene`](../../packages/scene/README.md)) | An imperative, three.js-shaped hierarchy (`Scene`, `SceneNode`, `Group`, `Mesh`, cameras, lights) drawn by the low-level `Renderer` from `@aura3d/engine/renderer`. Use it for custom renderers, tools and three.js ports. |
| ECS | `@aura3d/engine/ecs` ([`@aura3d/ecs`](../../packages/ecs/README.md)) | Data-oriented gameplay or simulation state: entities, components, queries and phased systems. |

## Scene builder (the usual path)

```ts
import { createAuraApp, camera, lights, primitives, scene } from "@aura3d/engine";

const app = createAuraApp("#app", {
  scene: scene({ background: "#0b0f14" })
    .add(primitives.box({ size: [1, 1, 1] }).runtime({ id: "crate" }))
    .add(lights.studio())
    .camera(camera.orbit({ distance: 4 }))
});
app.onFrame(({ time }) => app.nodes.require("crate").setRotation(0, time, 0));
```

The builder compiles to the renderer's own graph internally; you do not manage `SceneNode`s. See [engine lifecycle](engine-lifecycle.md).

## Scene graph

`Scene` owns a `root` node and a registry; `scene.createMesh`, `createGroup`, `createPerspectiveCamera` and `createLight` register nodes, `addChild` builds the hierarchy, and `Scene.update()` (or the renderer) recomputes world matrices. It also carries environment and background rotation, layers, bounds, queries and versioned serialization (`serializeScene`, `deserializeScene`). Main code: `packages/scene/src/Scene.ts`, `SceneNode.ts`, `Object3D.ts`, `Camera.ts`, `Light.ts`, `Renderable.ts`.

## ECS

A `World` holds entities and components; systems run in `"fixed"`, `"update"` and `"late"` phases. Built-in components cover transforms (`TransformComponent`, `WorldTransformComponent`, computed by `TransformSystem`), hierarchy (`HierarchyComponent`, `HierarchySystem`), cameras (`CameraComponent`, `CameraSystem`), lights (`LightComponent`), meshes (`MeshComponent`), names, tags and active state.

To draw ECS entities, `createECSRenderSource({ world, libraries })` from `@aura3d/engine/renderer` turns `MeshComponent` + `WorldTransformComponent` entities into render items for the low-level `Renderer`. ECS entities are not drawn by `createAuraApp`.

## Boundary

The scene builder and runtime nodes belong to the root `@aura3d/engine` package and are what `createAuraApp` draws. The ECS lives in `@aura3d/engine/ecs` (`@aura3d/ecs`) and the low-level scene graph in `@aura3d/engine/scene` (`@aura3d/scene`); neither is mounted by an app on its own. ECS entities reach the screen only through `createECSRenderSource` and the low-level renderer in `@aura3d/engine/renderer`.

## Current Limits

Not available as ECS components: materials beyond the mesh's material handle, animation state machines, physics bodies and instancing. Use the scene builder (`.physics(...)`, `AnimationController`, `instances.*`) or the subsystem packages for those, and keep ECS claims to the components and systems listed above.

## Combining them

A common split is ECS (or plain objects) for game state and the scene builder for presentation: systems update state, and an `app.onFrame` callback copies positions onto runtime nodes with `app.nodes.require(id).setPosition(...)`. The game runtime in `@aura3d/engine/game` follows the same pattern with its own session and runtime-node helpers (`game.runtimeNode`).

## Related

- [Engine lifecycle](engine-lifecycle.md)
- [API surface map](../agents/api-surface.md)
