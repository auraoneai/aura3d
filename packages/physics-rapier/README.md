# @aura3d/physics-rapier

The Rapier adapter for Aura3D: an Aura3D-typed API over `@dimforge/rapier3d-compat@0.20.0` for rigid bodies, colliders, joints, ray queries, kinematic characters and raycast vehicles. It is also the module that loads Rapier for the whole engine, so it owns the load modes and the typed missing-backend error.

`app.physics`, the root `physics` namespace and `PhysicsWorld` from `@aura3d/engine/physics` all run on this backend. Use this package directly when you want Rapier's own body model with no scene binding.

The compat build inlines the WASM, so it works with every supported bundler without a raw-`.wasm` loader. It is absent from app bundles that do not use physics; see [Physics: loading](../../docs/concepts/physics.md#loading-eager-lazy-stripped).

## Example

```ts
import { createRapierPhysics, getPhysicsBackendStatus, PHYSICS_BACKEND_MISSING } from "@aura3d/physics-rapier";

async function main(): Promise<void> {
  try {
    const world = await createRapierPhysics({ gravity: [0, -9.81, 0] });
    world.createBody({ type: "fixed", shape: { kind: "box", halfExtents: [10, 0.5, 10] } });
    const ball = world.createBody({ position: [0, 4, 0], shape: { kind: "sphere", radius: 0.5 } });
    const hero = world.createBody({ type: "kinematic-position", position: [2, 1, 0], shape: { kind: "capsule", halfHeight: 0.5, radius: 0.3 } });
    const controller = world.createCharacterController(0.01).enableSnapToGround(0.2);
    for (let i = 0; i < 60; i += 1) {
      hero.setPosition(controller.move(hero, [0.05, -0.1, 0]).nextPosition);
      world.step(1 / 60);
    }
    console.log(ball.position(), world.raycast([0, 10, 0], [0, -1, 0])?.timeOfImpact);
    world.dispose();
  } catch (error) {
    if ((error as { code?: string }).code !== PHYSICS_BACKEND_MISSING) throw error;
    console.error((error as Error).message); // includes the install command
  }
  console.log(getPhysicsBackendStatus().state); // "ready" | "missing" | "failed"
}
void main();
```

Await inside a function, never at module top level: a module-level `await` on an engine promise can deadlock a default Vite production build.

## API

| Export | What it does |
| --- | --- |
| `createRapierPhysics(options?)` | Loads and initializes Rapier, returns a `RapierPhysicsWorld`. Rejects with `PhysicsBackendMissingError` when the peer is not installed. |
| `createRapierPhysicsSync(options?)` | Same world, synchronously, once Rapier is initialized (`await ensurePhysics()` first in lazy builds). |
| `RapierPhysicsWorld` | `createBody`, `createRigidBody`, `createCollider`, `createJoint` (`fixed`, `hinge`/`revolute`, `slider`/`prismatic`, `spring`, `ball-socket`, `motorised-hinge`), `createCharacterController`, `createVehicleController`, `raycast`, `step`, `setGravity`, `bodies`, `debugSnapshot`, `remove*`, `dispose`. Shapes: `box`, `sphere`, `capsule`, `plane`, `mesh`, `convex-hull`, `heightfield`. Body types: `dynamic`, `fixed`, `kinematic-position`, `kinematic-velocity`. |
| `RapierBodyHandle`, `RapierColliderHandle`, `RapierJointHandle` | Transforms, velocities, forces, impulses, sleep, removal. |
| `RapierCharacterControllerHandle` | `enableAutostep`, `enableSnapToGround`, slope limits, slide, `move(target, delta)`. |
| `RapierVehicleControllerHandle` | Raycast wheels with tuning, commands and per-wheel state. |
| `createCollidersFromSidecar(world, urlOrBytes, options?)` | Builds fixed colliders from a generated `<id>.<hash8>.collision.glb` sidecar (box, capsule, convex or trimesh per mesh). Root entry only. |
| `ensurePhysics()`, `physicsLoadMode`, `physicsInitMode` | Initialize Rapier; report `"eager" \| "on-demand" \| "stripped"` and `"top-level-await" \| "lazy"`. |
| `getPhysicsBackendStatus()` | Observed backend state. |
| `PHYSICS_BACKEND_MISSING`, `PHYSICS_BACKEND_INSTALL_COMMAND`, `PhysicsBackendMissingError` | The typed failure contract. |

Escape hatches for features the adapter does not wrap: `unsafeRapierWorld()` on the world, `unsafeRapierBody()` and `unsafeRapierCollider()` on body handles. The caller does not own or free these objects.

The `@aura3d/physics-rapier/runtime` subpath has the same exports except `createCollidersFromSidecar`, so it does not pull in glTF parsing.

## Related

- [Physics](../../docs/concepts/physics.md) for the engine-level API built on this adapter.
- [@aura3d/physics](../physics/README.md) for `PhysicsWorld` and the rest of the solver package.
- Authored-unit arcade motion (`game.racing`, `game.kinematicBody`) does not use this adapter; see [Build a browser game](../../docs/guides/build-a-browser-game.md).

## Verification

`pnpm exec vitest run tests/unit/physics-rapier` covers the adapter and its optional-dependency boundary. `tests/browser/optional-rapier-physics.spec.ts` covers cold and cached initialization, queries, controllers, repeated disposal and console errors in a browser.
