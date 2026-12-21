# @aura3d/ecs

An entity-component-system runtime: generational entity ids, component registration with sparse-set and archetype storage, include/exclude queries, deferred command buffers, phased system scheduling, world serialization and profiling, plus built-in transform, hierarchy, camera, light, mesh, name, tag and active components.

Published on npm as `@aura3d/ecs` (depends on `@aura3d/core` and `@aura3d/math`); app code imports the same module from `@aura3d/engine/ecs`.

ECS is an optional way to organize gameplay or simulation state. Scenes rendered by `createAuraApp` are authored with the root scene builder, not with ECS; the ECS draws through the low-level renderer via `createECSRenderSource` from `@aura3d/engine/renderer`. See [scene graph versus ECS](../../docs/concepts/scene-vs-ecs.md) for when to use which.

## What it provides

| Area | Exports |
|---|---|
| World | `World` (`createEntity`, `destroyEntity`, `add`, `remove`, `get`, `has`, `query`, `registerComponent`, `update`, `systems`, `getVersion`) |
| Entities | `Entity`, `EntityManager`, `EntityRef`, `assertEntity`, `sameEntity`, `entityKey` |
| Components and storage | `ComponentRegistry`, `ComponentStore`, `ComponentCtor`, `ComponentSchema`, `componentName`, `SparseSet`, `Bitset`, `Archetype` |
| Queries | `Query` (`toArray`, `forEach`, `first`, `single`, `matches`), `QueryOptions` (`include`, `exclude`) |
| Deferred changes | `CommandBuffer` (`createEntity`, `destroyEntity`, `add`, `remove`, `flush(world)`) |
| Systems | `System` (`name`, `phase`: `"fixed"` / `"update"` / `"late"`, `priority`, `before`, `after`), `SystemScheduler`, `SystemContext` (`deltaTime`, `elapsedTime`, `frame`) |
| Built-in components | `TransformComponent`, `WorldTransformComponent`, `HierarchyComponent`, `NameComponent`, `TagComponent`, `ActiveComponent`, `CameraComponent`, `LightComponent`, `MeshComponent` (with skinning palette binding) |
| Built-in systems | `TransformSystem` (world and normal matrices, parents before children), `HierarchySystem` (`setParent`, `addChild`, sibling order, cycle checks, traversal), `ActiveSystem` (active-in-hierarchy), `CameraSystem` |
| Save and inspect | `serializeWorld`, `deserializeWorld(serialized, componentTypes)`, `profileWorld` |

## Example

```ts
import { World, TransformComponent, HierarchyComponent, NameComponent, TransformSystem, WorldTransformComponent, type System } from "@aura3d/engine/ecs";

class Velocity { constructor(public x = 0, public y = 0, public z = 0) {} }

const world = new World();
const move: System = {
  name: "move",
  phase: "update",
  update(w, { deltaTime }) {
    w.query({ include: [TransformComponent, Velocity] }).forEach((entity) => {
      const t = w.get(entity, TransformComponent)!;
      const v = w.get(entity, Velocity)!;
      t.position = [t.position[0] + v.x * deltaTime, t.position[1] + v.y * deltaTime, t.position[2] + v.z * deltaTime];
    });
  }
};
world.systems.add(move, world);
world.systems.add(new TransformSystem(), world);

const ball = world.createEntity();
world.add(ball, NameComponent, new NameComponent("ball"));
world.add(ball, TransformComponent, new TransformComponent([0, 1, 0]));
world.add(ball, HierarchyComponent, new HierarchyComponent());
world.add(ball, Velocity, new Velocity(1, 0, 0));

world.update({ deltaTime: 1 / 60, elapsedTime: 1 / 60, frame: 1 });
console.log(world.get(ball, WorldTransformComponent)?.worldMatrix);
```

Any class can be a component; `world.add` registers it on first use. `TransformSystem` only processes entities that have both `TransformComponent` and `HierarchyComponent`. Set parents with `HierarchySystem.setParent` so hierarchy depth stays correct.

## Rendering ECS entities

`createECSRenderSource({ world, libraries })` from `@aura3d/engine/renderer` turns entities with `MeshComponent` + `WorldTransformComponent` into render items (and `LightComponent` entities into lights) for the low-level `Renderer`. `libraries` maps the geometry and material names a `MeshComponent` refers to. There are no ECS components for materials, animation state machines, physics bodies or instancing; use the scene builder or the matching subsystem directly for those.

## Related

- [`@aura3d/scene`](../scene/README.md), [`@aura3d/core`](../core/README.md).
- `@aura3d/debug` `ECSInspector` snapshots a world for diagnostics ([`@aura3d/debug`](../debug/README.md)).

Tests: `tests/unit/ecs/`, `tests/integration/scene-ecs-contracts.test.ts`.
