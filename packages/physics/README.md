# @aura3d/physics

The physics solver package behind Aura3D: Rapier-backed rigid bodies, colliders, joints, contacts, queries and controllers, plus deterministic authored-unit game motion, mesh and SDF queries, and standalone solvers for fluids, destruction, deformables, MLS-MPM continua, ropes and Pacejka vehicles.

## How to use it

Most projects never import this package by name:

- **`app.physics`** on any `createAuraApp` app, and the root **`physics`** namespace (`physics.worldAsync`, `physics.particleFluids`, `physics.mpm`, `physics.rope`, ...), both from `@aura3d/engine`, cover gameplay physics.
- **`@aura3d/engine/physics`** re-exports this package in full, with `@aura3d/engine/physics/solverless` (no solver load) and `@aura3d/engine/physics/world` (`PhysicsWorld`, `ensurePhysics`) as narrower entries.

Import `@aura3d/physics` directly only when you use the solver without the engine. It has the same three entries: `@aura3d/physics`, `@aura3d/physics/solverless`, `@aura3d/physics/world`.

The rigid-body solver is Rapier (`@dimforge/rapier3d-compat@0.20.0`, installed through `@aura3d/physics-rapier`). In browser builds it loads on demand: `await ensurePhysics()` before constructing a `PhysicsWorld` synchronously.

```ts
import { ensurePhysics, PhysicsWorld, Shape } from "@aura3d/engine/physics";

async function run(): Promise<void> {
  await ensurePhysics();
  const world = new PhysicsWorld({ gravity: [0, -9.81, 0] });
  const floor = world.createRigidBody({ type: "static" });
  world.createCollider(floor, { shape: Shape.box(10, 0.5, 10) });
  const crate = world.createRigidBody({ type: "dynamic", position: [0, 3, 0], mass: 1 });
  world.createCollider(crate, { shape: Shape.box(0.25, 0.25, 0.25) });
  for (let i = 0; i < 60; i += 1) world.step(1 / 60);
  console.log(crate.position);
  world.dispose();
}
void run();
```

## What is in it

- **Rigid bodies:** `PhysicsWorld`, `RigidBody`, `Collider`, `Shape` (box, sphere, capsule, plane, mesh, convex hull, heightfield), `Constraint` (fixed, hinge, slider, ball-socket, spring, motorised hinge), `CollisionEventQueue`, raycasts and sphere casts, `timeOfImpact`, opt-in CCD, `PhysicsStepper`.
- **Physical controllers:** `PhysicsCharacterController`, `PhysicsVehicleController` (created from a `PhysicsWorld`).
- **Authored-unit game motion:** `KinematicWorld`, `KinematicBody`, `HitboxWorld`, hitbox, hurtbox, pushbox and guardbox volumes, `FightingCharacterController`, `ArcadeCharacterController`, arcade vehicle telemetry samplers.
- **Geometry:** `MeshBVH`, `createMeshSurfaceQuery`, SDF baking and sampling, `sliceMeshByPlane`, `shatterMeshVoronoi`, voxel meshing.
- **Standalone solvers** (the engine's `physics.*` builders step, draw and collide these for you): `PbfFluidSolver`, `ParticleSurfaceField` and `WhitewaterSolver` (both `prototype`), `AvbdStructureSolver`, `GpuAvbdSolver`, `NeuralDeformableSolver`, `MlsMpmSolver`, `XpbdRopeSystem`, `PacejkaVehicleController`.
- **Sand, snow, mud and wet sand** (`MlsMpmSolver`): moving spheres, boxes and capsules with friction (`setColliders`, up to 16), several materials in one solver, and `substeps: "auto"`. When a budget caps `"auto"` too low, the step covers less time (`advancedSeconds`) instead of becoming unstable. A collider thinner than about 1.5 grid cells can leak material. In a WebGPU test no particle was more than 5 mm inside a wheel of 13 capsules driven through 50,000 sand particles, on an Apple M4 Mac (headless Chrome 159) and an NVIDIA L40S (headless Chromium 150, Linux) ([evidence](../../evidence/gpu-verify/6.7.0/summary.json)).
- **Bridges:** `ScenePhysicsBridge`, `ECSPhysicsBridge`, `PhysicsDebugDraw`.

The full module map is in [docs/physics/runtime.md](../../docs/physics/runtime.md).

## Related

- [Physics](../../docs/concepts/physics.md): `app.physics`, the `physics` namespace, loading modes and navigation.
- [@aura3d/physics-rapier](../physics-rapier/README.md): the Rapier adapter used directly.
- [@aura3d/navigation-recast](../navigation-recast/README.md): navmesh, paths and crowds.

## Verification

`pnpm exec vitest run tests/unit/physics` covers the solver contract (single solver, backend neutrality, joints, CCD, on-demand loading, missing-backend errors) and the advanced solvers. `tests/browser/physics-browser.spec.ts` covers browser physics pixels. `pnpm verify:exports` and `pnpm verify:imports` check export consistency.
