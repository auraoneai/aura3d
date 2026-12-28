# Solver package reference: `@aura3d/engine/physics`

This page maps the physics solver package. Application code reaches it as `@aura3d/engine/physics` (plus `/physics/solverless` and `/physics/world`); the same source is published standalone as `@aura3d/physics`. For gameplay physics on a mounted app (`app.physics`), the root `physics` namespace, loading modes and navigation, start at [Physics](../concepts/physics.md).

## Entry points

| Specifier | Contents | Loads Rapier? |
| --- | --- | --- |
| `@aura3d/engine/physics` (`@aura3d/physics`) | Everything below. | Yes, through `PhysicsWorld`. |
| `@aura3d/engine/physics/solverless` (`@aura3d/physics/solverless`) | Shapes, `PhysicsStepper`, `ScenePhysicsBridge`, `PhysicsDebugDraw`, collider ray and sphere casts, mesh BVH and surface queries, SDF, slicing and shatter helpers, and the advanced solver classes. `PhysicsWorld` appears only as a type; kinematic and hitbox worlds and the ECS bridge are not here. | No. |
| `@aura3d/engine/physics/world` (`@aura3d/physics/world`) | `PhysicsWorld` and its descriptor types, `ensurePhysics`, `physicsInitMode`, `physicsLoadMode`. | Yes. |

Import from `/solverless` when a module only needs geometry or helper values, so a bundler does not keep Rapier for it.

## Rigid bodies on Rapier

```ts
import { ensurePhysics, PhysicsStepper, PhysicsWorld, Shape } from "@aura3d/engine/physics";

async function run(): Promise<void> {
  await ensurePhysics(); // resolves at once in an eager build
  const world = new PhysicsWorld({ gravity: [0, -9.81, 0], seed: 7 });
  const floor = world.createRigidBody({ type: "static" });
  world.createCollider(floor, { shape: Shape.box(10, 0.5, 10) });
  const crate = world.createRigidBody({ type: "dynamic", position: [0, 3, 0], mass: 1 });
  world.createCollider(crate, { shape: Shape.box(0.25, 0.25, 0.25), material: { friction: 0.6 } });

  const stepper = new PhysicsStepper(1 / 60);
  const { steps, alpha } = stepper.advance(1 / 30, world); // fixed steps run, and the interpolation alpha
  console.log(steps, alpha, world.snapshot().stats.bodies);
  world.dispose();
}
void run();
```

| Area | Names | Source |
| --- | --- | --- |
| World and stepping | `PhysicsWorld` (`createRigidBody`, `createCollider`, `createConstraint`, `createVehicleController`, `createCharacterController`, `step`, `raycast`, `raycastAll`, `sphereCast`, `snapshot`, `dispose`), `PhysicsWorldDescriptor` (`gravity`, `fixedDelta`, `solverIterations`, `enableSleeping`, `seed`, `continuousCollision`, `backend: "rapier" \| "auto"`), `PhysicsStepper` | `packages/physics/src/PhysicsWorld.ts`, `PhysicsStepper.ts` |
| Bodies and colliders | `RigidBody`, `Collider`, `ColliderDescriptor` (`shape`, `sensor`, `filter`, `material`), `Shape.box/sphere/capsule/plane/mesh/convexHull/heightfield` | `RigidBody.ts`, `Collider.ts`, `Shape.ts` |
| Contacts | `CollisionEventQueue`, `CollisionEvent`, `Contact` (begin, stay, end) | `CollisionEvents.ts` |
| Joints | `Constraint`, `ConstraintDescriptor`: fixed, hinge, slider, ball-socket, spring, motorised hinge | `Constraint.ts`, `Constraints.ts` |
| Queries | `raycastCollider`, `sphereCastCollider`, `timeOfImpact` (swept AABB), `groundHeightRaycaster` | `Raycast.ts`, `TimeOfImpact.ts` |
| Physical controllers | `PhysicsCharacterController` (auto-step, slope limits, snap-to-ground, `move`), `PhysicsVehicleController` (raycast wheels; `validatePhysicsWheelTuning` and friends) | `PhysicalCharacterController.ts`, `PhysicalVehicleController.ts` |
| Bridges and debug | `ScenePhysicsBridge`, `ECSPhysicsBridge`, `PhysicsDebugDraw` | `ScenePhysicsBridge.ts`, `ECSPhysicsBridge.ts`, `PhysicsDebugDraw.ts` |

Rapier is the only solver. Passing any other `backend` throws; see [docs/architecture/physics-backend-decision.md](../architecture/physics-backend-decision.md). With the same seed, descriptors and `step` sequence, snapshots are identical (`tests/unit/physics/h1-root-promotions.test.ts`).

`ScenePhysicsBridge` composes representable parent transforms and rejects sheared, reflected or singular world poses instead of approximating them; collider scale is not synchronized.

## Authored-unit game motion

These classes do not use Rapier. They are deterministic, fixed-step motion and combat volumes for arcade and fighting games, and the root `game` kits build on them.

| Names | What they do |
| --- | --- |
| `KinematicWorld`, `KinematicBody` | Platformer and fighter bodies: gravity, ground snap, bounds, lane lock, move, jump, dash, fast-fall, crouch, knockback, pushbox separation. |
| `HitboxWorld`, `collisionVolume`, `hitbox`, `hurtbox`, `pushbox`, `guardbox` (`createHitbox` and the other aliases), `checkpointVolume`, `triggerZoneVolume`, `hazardZoneVolume`, `spawnZoneVolume`, `platformSurfaceVolume`, `trackSegmentVolume` | Typed combat and gameplay volumes, overlap tests (`overlapsVolume`, `overlapsAabb`) and debug descriptors. |
| `FightingCharacterController` / `createFightingCharacterController`, `ArcadeCharacterController` | Authored-unit character motion. |
| `sampleArcadeVehicleTelemetry`, `sampleVehicleDrivetrain`, `sampleVehicleDamage`, `sampleVehicleEffectEmitters`, `sampleRacingAiDriver`, `samplePacejkaTireForces`, `evaluatePacejkaForce` | Telemetry and force samplers; they do not integrate a vehicle. |

```ts
import { KinematicWorld } from "@aura3d/engine/physics";

const arena = new KinematicWorld({ gravity: -18, groundY: 0 });
const player = arena.createBody({ id: "player", position: [0, 0, 0], maxSpeed: 4.5, jumpSpeed: 7 });
player.move(1);
player.jump();
arena.step(1 / 60);
```

## Geometry and fields

| Names | What they do |
| --- | --- |
| `buildMeshBVH`, `MeshBVH`, `raycastMesh`, `raycastMeshBruteForce` | Triangle BVH and ray queries over indexed meshes. |
| `createMeshSurfaceQuery` | Cached height, normal and grip sampling over a mesh (also a root export). |
| `bakeMeshToSdf3D`, `sampleSdf3D`, `sampleSdfGradient3D`, `packSdfToRgba16Float`, `SDF_RESOLUTIONS` | Signed-distance fields for colliders and effects. |
| `sliceMeshByPlane`, `shatterMeshVoronoi`, `createShatterReformShaderSpec` | Mesh slicing, Voronoi fracture and shard reform transitions. |
| `greedyMeshVoxelSubgrid`, `DEFAULT_VOXEL_PALETTE`, `DEFAULT_MAX_VOXELS` | Voxel meshing for voxel destruction. |
| `computeMeshCentroidAndVolume`, `computeSignedMeshVolume`, `computeParallelTransportFrames` | Mesh mass properties and curve frames. |

## Advanced solvers

The root `physics` namespace wraps these as scene-node builders (`physics.particleFluids`, `physics.fluidSurface`, `physics.whitewater`, `physics.destructible`, `physics.gpuAvbd`, `physics.deformable`, `physics.mpm`, `physics.rope`, `physics.vehicle`); see [Physics](../concepts/physics.md#advanced-solver-builders). The builders step, draw and collide the solvers for you. Use the classes directly when you drive rendering yourself.

| Class | Model | Presets |
| --- | --- | --- |
| `PbfFluidSolver` | Position-based fluids (liquid, jelly, smoke) | `PBF_FLUID_MODES` |
| `ParticleSurfaceField` (`prototype`) | Turns particles into a grid of values that are negative inside the liquid, ready for marching cubes. `sample` reads the grid and `evaluate` reads the exact field at a point. CPU only | none |
| `WhitewaterSolver` (`prototype`) | Spray, foam and bubbles that follow a `PbfFluidSolver` without changing it. CPU only | `WHITEWATER_SPRAY`, `WHITEWATER_FOAM`, `WHITEWATER_BUBBLE` |
| `AvbdStructureSolver`, `buildBrickWallSpec` | Rigid blocks with breakable welds | `AVBD_MATERIALS`, `AVBD_MATERIAL_NAMES` |
| `GpuAvbdSolver`, `colorBodyGraph`, `colorConstraintGraph`, `GPU_AVBD_WGSL` | Graph-colored AVBD on WebGPU compute | as above |
| `NeuralDeformableSolver`, `createNeuralMultigridWeights`, `NEURAL_DEFORMABLE_WGSL` | Multigrid soft body, hair rods, tearing cloth | `DEFORMABLE_MODES`, `CLOTH_WEAVE_PRESETS`, `CLOTH_WEAVE_MATERIALS` |
| `MlsMpmSolver`, `MLS_MPM_WGSL` | MLS-MPM continuum (snow, sand, jelly, ink, mud, wet sand) with moving colliders; `attachWebGpuDevice` or CPU fallback | `MLS_MPM_MATERIALS`, `MLS_MPM_MATERIAL_NAMES`, `MLS_MPM_MAX_COLLIDERS` |
| `XpbdRopeSystem` | XPBD rope, cable, chain, hose, vine with breakable segments | `XPBD_ROPE_STYLES`, `XPBD_ROPE_STYLE_PRESETS` |
| `PacejkaVehicleController` | 4-wheel raycast suspension with Pacejka tire forces, drivetrain and surfaces | `PACEJKA_VEHICLE_PRESETS`, `VEHICLE_SURFACE_PROFILES` |

The classes know nothing about Rapier; the builders add that collision through `nativeProjectPointOutOfCollider(point, radius, collider, body)`, exported from `/solverless`.

### Colliders, materials and substeps in `MlsMpmSolver`

`physics.mpm` fills in the colliders from the app's physics world. When you drive the solver yourself, pass them before each step:

```ts
import { MlsMpmSolver } from "@aura3d/engine/physics/solverless";

const solver = new MlsMpmSolver({ material: "sand", particles: 4096, substeps: "auto" });
solver.emitBlock([0, 0.8, 0], [12, 12, 12]);
solver.emitSphere([0, 2, 0], 0.4, undefined, undefined, "mud");

let x = -1.2;
for (let frame = 0; frame < 60; frame += 1) {
  x += 1 / 60;
  solver.setColliders([
    { shape: "sphere", position: [x, 0.4, 0], rotation: [0, 0, 0, 1], dimensions: [0.4, 0, 0], linearVelocity: [1, 0, 0], friction: 0.8 }
  ]);
  const { substeps, maxSpeed } = solver.step(1 / 60);
  console.log(substeps, maxSpeed);
}
```

- `setColliders` takes up to 16 (`MLS_MPM_MAX_COLLIDERS`) spheres, boxes and capsules in the solver's space. `dimensions` is the radius for a sphere, the half extents for a box, and radius then half height for a capsule along its local Y axis. `linearVelocity` and `angularVelocity` (rad/s) default to 0 and `friction` to 0.5. Bad input throws `RangeError`.
- The list stays until you replace it, and the solver does not move the colliders. Pass `[]` to remove them.
- `materialIds` holds one index into `MLS_MPM_MATERIAL_NAMES` per particle. `physics.mpm` draws each material in its own colour; if you draw the particles yourself, use the ids to do the same.
- `substeps` is an integer from 1 to 64 (default 4) or `"auto"`, which picks 1 to 32 each step. With `"auto"`, `setSolverBudget({ substeps })` sets the ceiling.
- When that ceiling is below what the live materials need, an `"auto"` step covers less time than `dt`, so the simulation runs in slow motion instead of becoming unstable. `advancedSeconds` in the step result is the time covered, and `solver.time` adds it up. A fixed count always covers the whole step. Either way a step covers at most 0.04 seconds.
- A collider thinner than about 1.5 grid cells (`dx`) can leak material.

### Shared device API

`GpuAvbdSolver`, `MlsMpmSolver` and `NeuralDeformableSolver` share this device API:

| Member | Use |
| --- | --- |
| `attachWebGpuDevice(device)`, `detachWebGpuDevice()` | Move the solver onto a WebGPU device, or back to the CPU. |
| `backend`, `gpuFallbackReason` | Where it runs now, and why it left the GPU. |
| `setSolverBudget(budget)` | Iterations, substeps or V-cycles per step. |
| `gpuReadbacksLanded`, `whenGpuIdle()` | Count of finished readbacks, and a promise for all submitted work. |
| `markCpuStateDirty()` | Call after editing positions in JavaScript, so the edit is uploaded. Edit only on frames where a readback landed. |
| `enableGpuDisplay(...)`, `gpuDisplayBuffers()`, `gpuDisplayStep` | GPU buffers a renderer on the same device can draw in the frame they are solved. The renderer binds them through `RenderItem.gpuStreams`. |

They are covered by unit tests (`tests/unit/physics/gpu-neural-mpm-avbd.test.ts`, `tests/unit/physics/mls-mpm-colliders.test.ts`, `tests/unit/physics/mls-mpm-materials.test.ts`, `tests/unit/physics/fluid-surface.test.ts`, `tests/unit/physics/whitewater.test.ts`, `tests/unit/physics/voxel-voronoi-marching-rope.test.ts`, `tests/unit/rendering/cloth-destruction-fx.test.ts`, `tests/unit/rendering/space-frontier-systems.test.ts`). Real-GPU captures of the builders come from `examples/physics-fx-verify/`; [Physics](../concepts/physics.md#advanced-solver-builders) says which features they cover and gives the 6.7 measurements.

## Verification

- Solver and contract: `tests/unit/physics/` (for example `backend-neutral-contract.test.ts`, `single-solver-ownership.test.ts`, `public-joints.test.ts`, `ccd-or-fast-body.test.ts`, `on-demand-physics.test.ts`, `backend-missing.test.ts`).
- App runtime: `tests/unit/agent-api/physics-root-collision.test.ts`, `tests/unit/agent-api/lazy-physics-world.test.ts`, `tests/unit/agent-api/physics-bind-nodes.test.ts`.
- Browser: `tests/browser/physics-browser.spec.ts`, `tests/browser/physics-root-receipts.spec.ts`.

```sh
pnpm exec vitest run tests/unit/physics --reporter=dot
```

## Limits

- CCD is opt-in and uses adaptive substeps; `timeOfImpact` sweeps finite world AABBs and ignores rotation and infinite planes. The fastest awake body and the smallest collider set the substep count for the whole world; `maxSubSteps` with `onSubstepLimit: "clamp"` bounds it.
- A body moved with `setPosition()` and then put to `sleep()` stays asleep there, even while the contacts it left behind end; a moving body that touches it, or `wake()`, wakes it.
- `mesh` and `heightfield` colliders are static-only.
- Navigation and crowds are not in this package; they live in [@aura3d/navigation-recast](../../packages/navigation-recast/README.md).
