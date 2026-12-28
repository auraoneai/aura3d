# Physics

Aura3D ships physics in four layers. Pick the highest one that does the job:

| Layer | Import | What it is for |
| --- | --- | --- |
| `app.physics` | `@aura3d/engine` (on every `createAuraApp` app) | Gameplay physics on a mounted scene: bodies declared with `.physics({...})`, runtime bodies, impulses, joints, sensors, raycasts, collision layers, events, debug lines. |
| `physics` namespace | `@aura3d/engine` | Standalone worlds without an app (`physics.world`, `physics.worldAsync`, `physics.worldFromScene`), shape helpers, and scene-node builders for particle fluids, liquid surfaces, destructible walls, deformables, MLS-MPM (sand, snow, mud), GPU AVBD, Voronoi shatter, XPBD ropes and Pacejka vehicles. |
| Solver package | `@aura3d/engine/physics` (also published as `@aura3d/physics`) | The classes underneath: `PhysicsWorld`, `RigidBody`, `Collider`, `Shape`, `Constraint`, `PhysicsStepper`, kinematic and hitbox worlds, mesh BVH and surface queries, and the advanced solver classes. See [the solver package reference](../physics/runtime.md). |
| Rapier adapter | `@aura3d/physics-rapier` | A direct, Aura3D-typed adapter over Rapier (`createRapierPhysics`) for projects that want Rapier's own body, joint, character and vehicle model. |

Every rigid-body path above runs on one solver: Rapier (`@dimforge/rapier3d-compat@0.20.0`). `PhysicsWorldDescriptor.backend` accepts only `"rapier"` or `"auto"`. The reasoning is recorded in [docs/architecture/physics-backend-decision.md](../architecture/physics-backend-decision.md). Navigation (navmesh, paths, crowds) is a separate optional package; see [Navigation](#navigation) below.

Game-level motion that is not rigid-body simulation (platformer, racing and fighting kits, `game.kinematicBody`, `game.collisionWorld`) lives in the `game` namespace and is documented in the [browser game guide](../guides/build-a-browser-game.md).

## Install the Rapier backend

`@dimforge/rapier3d-compat` is an optional peer of `@aura3d/engine`. Install it in any project that declares `.physics({...})`, touches `app.physics`, calls `preloadPhysics()`, builds a `PhysicsWorld`, or uses a genre kit that builds one:

```bash
npm install @dimforge/rapier3d-compat@0.20.0
```

Installing `@aura3d/physics` or `@aura3d/physics-rapier` pulls Rapier in through their dependencies.

When the backend is missing, the failure is typed:

- `error.code === "PHYSICS_BACKEND_MISSING"` and `error.installCommand` holds the command above. `app.physics`, `new PhysicsWorld()` and declared bodies throw it synchronously; `createRapierPhysics()` and `preloadPhysics()` reject with it.
- `createAuraApp` keeps the app alive: `app.diagnostics().errors` contains the message, the canvas shows the error overlay, and declared bodies stay unsimulated.
- `aura3d doctor` fails a project whose `src/` uses physics while the backend cannot be resolved, and prints the same command.

## Loading: eager, lazy, stripped

Rapier is a large WASM module, so the engine lets you pay for it only when physics is used.

**Browser builds of the packed `@aura3d/engine` load Rapier on demand.** A scene with declared bodies starts the download during mount. Before you use physics synchronously, await one of:

- `await app.ready()` after mounting a scene with bodies, or `await app.physics.ready?.()` before imperative `app.physics` calls (`ready` is optional in the `AuraPhysicsRuntime` type, but every runtime the engine returns provides it).
- `await preloadPhysics()` from `@aura3d/engine` before constructing a standalone world or a genre kit synchronously.
- `await physics.worldAsync(options)` or `await physics.worldFromSceneAsync(scene)`, which load the solver and build the world in one step.
- `await ensurePhysics()` from `@aura3d/engine/physics` (also exported by `/physics/world` and `@aura3d/physics-rapier`).

`physicsLoadMode` reports how the current build loads Rapier (`"eager" | "on-demand" | "stripped"`), and `physicsInitMode` reports `"top-level-await"` or `"lazy"`. To force one mode at runtime, pass `physics: { load: "eager" }` or `physics: { load: "on-demand" }` to `createAuraApp`.

**The Vite plugin chooses at build time.** `aura3d()` from `@aura3d/assets/vite` takes `physics: "auto" | "lazy" | true | false`:

```ts
// vite.config.ts
import { defineConfig } from "vite";
import { aura3d } from "@aura3d/assets/vite";

export default defineConfig({ plugins: [aura3d({ physics: "auto" })] });
```

- `"auto"` (default): on `vite build` the plugin scans your app's module graph for physics usage. Any match keeps Rapier: `.physics(`, `app.physics`, `preloadPhysics`, `ensurePhysics`, `PhysicsWorld`, `@aura3d/physics`, `@dimforge/rapier*`, genre kits (`game`, `games`, `createGame*`), and every engine export that declares bodies internally. That list is generated from the engine source into `packages/assets/src/vite/physicsEntryPoints.generated.ts`. When the scan cannot tell which member you use (`prefabs[name]`, `import("@aura3d/engine")`), it keeps Rapier. Only when nothing matches is the solver replaced with a stub, so no Rapier chunk is emitted. The build log prints `[aura3d] physics kept (...)` or `[aura3d] physics stripped: ...`. A stripped app that uses physics anyway gets `PHYSICS_BACKEND_MISSING` with the message `physics was stripped at build time because no physics usage was found; set aura3d({ physics: true }) in vite.config`. `vite dev` and SSR builds never strip.
- `"lazy"`: Rapier stays in the build as a separate chunk and is fetched when a scene declares bodies or `app.physics` is first touched. Until it loads, declared bodies and `onCollision` / `onCollisionWith` / `onTriggerEnter` / `onTriggerExit` handlers queue, `app.physics.step()` and `contacts()` return `[]`, and every other `app.physics` call throws a typed error with `error.code === "PHYSICS_NOT_READY"`.
- `true` always keeps Rapier; `false` always strips it.

The measurements behind this design (chunk sizes, network timelines, identical simulation results across modes) are in `evidence/physics-519/README.md`.

**Bundler targets without top-level await.** The eager initializer uses top-level `await`, which needs an ES2022+ module build. For `es2020`, IIFE or CJS output, resolve the `aura3d-no-tla` condition (esbuild `conditions`, Vite `resolve.conditions`, Rollup node-resolve `exportConditions`) and call `await ensurePhysics()` before creating a world. Other bundlers that need the synchronous eager start can select the `aura3d-physics-eager` condition.

## `app.physics`: gameplay physics on a mounted app

Declare bodies on scene nodes, or create them at runtime. Bodies declared on nodes are registered under the node name.

```ts
import { createAuraApp, createCollisionLayers, material, primitives, scene } from "@aura3d/engine";

const layers = createCollisionLayers({
  bullet: ["enemy", "wall"],
  enemy: ["bullet", "wall"],
  wall: ["bullet", "enemy"]
});

const app = createAuraApp("#stage", {
  scene: scene()
    .add(primitives.box({ name: "ground", size: [14, 0.5, 8] }).position(0, -0.25, 0)
      .physics({ type: "static", shape: "box", halfExtents: [7, 0.25, 4] }))
    .add(primitives.box({ name: "crate", material: material.pbr({ color: "#c98b4b" }) })
      .position(0, 0.5, 0)
      .physics({ type: "dynamic", shape: "box", halfExtents: [0.25, 0.25, 0.25], mass: 1 })),
  physics: { layers, gravity: [0, -9.81, 0] }
});

async function start(): Promise<void> {
  await app.ready(); // the Rapier backend is loaded once this resolves
  app.physics.bodies.require("crate").applyImpulse([4, 0, 0]);
  app.onFrame(({ dt }) => {
    app.physics.step(dt);
  });
}
void start();
```

Call `start()` from a function, never as a module top-level `await`: a module-level `await` on an engine promise can deadlock a production Vite build.

What `app.physics` offers (`AuraPhysicsRuntime`):

| Area | Members |
| --- | --- |
| Bodies | `bodies.get/require/has/ids/all`, `createBody(spec)`, `removeBody(id)`. A body handle has `position`, `velocity`, `angularVelocity`, `sleeping`, `applyForce`, `applyTorque`, `applyImpulse`, `applyAngularImpulse`, `applyImpulseAtPoint`, `setVelocity`, `setAngularVelocity`, `setPosition`, `teleport`, `wake`, `sleep`. |
| Joints | `createJoint({ kind, bodyA, bodyB, anchor, axis, ... })` with `kind` one of `fixed`, `hinge` (alias `revolute`), `slider` (alias `prismatic`), `ball-socket`, `spring`, `motorised-hinge`. Anchors are world space. The handle has `setEnabled`, `setMotorSpeed`, `remove`. |
| Queries | `queries.raycast`, `raycastAll`, `sphereCast`, `overlapSphere`, `overlapBox`. Each takes `maxDistance`, `layers` and `ignore` (body ids). |
| Events | `onCollision`, `onCollisionWith(nodeName, ...)`, `onTriggerEnter`, `onTriggerExit`. Events carry `phase` (`begin`/`stay`/`end`), both body handles and node names, `normal`, `point`, `penetration`, `sensor` and `relativeSpeed`. |
| Stepping | `step(dt)`, `contacts()`, `gravity()`, `setGravity()`, `backend()` (solver selection plus CCD telemetry), `ready()`. |
| Debug | `debugLines(options)` returns plain line segments for colliders, contacts, normals, joints, sleeping bodies and any rays you pass; `debugBudget(options)` reports requested, emitted and dropped line counts. |
| Layers | `layers` holds what you passed as `createAuraApp(..., { physics: { layers } })`. `createCollisionLayers` supports up to 16 layers; masked pairs generate no contacts. |

App options under `physics`: `layers`, `gravity`, `seed` (recorded repeatability provenance), `continuousCollision`, `bindNodes` (write each dynamic body's pose back to its runtime node after every `step()`; off by default), and `load`.

Sensors and a pickup:

```ts
const collected = new Set<string>();
app.physics.createBody({ name: "ammo", type: "static", shape: "sphere", radius: 0.3, position: [2, 0.3, 0], sensor: true });
app.physics.onTriggerEnter((event) => {
  const pickup = [event.nodeA, event.nodeB].find((name) => name === "ammo");
  if (pickup && !collected.has(pickup)) {
    collected.add(pickup);
    app.physics.removeBody(pickup);
  }
});
```

A motorised door hinge:

```ts
app.physics.createBody({ name: "frame", type: "static", shape: "box", position: [0, 0.6, 0], halfExtents: [0.06, 0.6, 0.06] });
app.physics.createBody({ name: "door", shape: "box", mass: 2.4, position: [0.55, 0.6, 0], halfExtents: [0.5, 0.55, 0.04] });
const door = app.physics.createJoint({
  kind: "motorised-hinge", bodyA: "frame", bodyB: "door",
  anchor: [0, 0.6, 0], axis: [0, 1, 0], motorSpeed: 0, maxMotorTorque: 6
});
door.setMotorSpeed(1.8);
```

Prefer `sphereCast` over `raycast` when the moving thing has width; a zero-radius ray slips between colliders a real projectile would hit.

Worked routes: recipe 16 in [docs/agents/recipes.md](../agents/recipes.md) (`docs/agents/recipes-src/physics-basics`), and the clean-room tests `tests/clean-room/top-down-shooter`, `tests/clean-room/physics-puzzle` and `tests/clean-room/physics-sandbox`.

### Shapes

| Shape | Dynamic | Static | Declared on a node with |
| --- | --- | --- | --- |
| `box` | yes | yes | `shape: "box", halfExtents` |
| `sphere` | yes | yes | `shape: "sphere", radius` |
| `capsule` | yes | yes | `shape: "capsule", radius, halfHeight` |
| `plane` | no | yes | `shape: "plane", normal, constant` |
| `convexHull` | yes | yes | `shape: physics.convexHull(vertices, indices)` |
| `mesh` | no | yes | `shape: physics.mesh(vertices, indices)` |
| `heightfield` | no | yes | `shape: physics.heightfield(rows, cellSize)` |

`mesh` and `heightfield` are static-only. A capsule's `halfHeight` is the half-length of its cylinder, so it rests `radius + halfHeight` above a floor. A capsule or cylinder primitive whose physics spec names no shape gets a collider sized from the visible `size`. Unsupported combinations throw with a message instead of silently becoming a box. `model(asset, { collider: "auto" | "bounds" | false })` selects how a model's collider is derived.

The collision receipt `evidence/receipts/physics-root-collision/<version>.json` (from `tests/browser/physics-root-receipts.spec.ts`) drops box, sphere and capsule bodies onto a static ground through `createAuraApp` and records rest heights and pairs. It does not cover mesh or heightfield colliders, joints or vehicles.

## The `physics` namespace

### Standalone worlds

Use these for headless simulation, tests, or a world that is not tied to one app:

```ts
import { physics, primitives, scene } from "@aura3d/engine";

async function simulate(): Promise<void> {
  const world = await physics.worldAsync({ gravity: [0, -9.81, 0], fixedDelta: 1 / 60 });
  world.createBody({ type: "static", shape: physics.plane([0, 1, 0], 0) });
  const ball = world.createBody({ type: "dynamic", position: [0, 4, 0], mass: 1, shape: physics.sphere(0.5) });
  for (let i = 0; i < 120; i += 1) world.step(1 / 60);
  console.log(ball.position[1], physics.debug(world).bodyCount);
  world.dispose();

  const fromScene = await physics.worldFromSceneAsync(
    scene().add(primitives.sphere({ name: "ball" }).position(0, 3, 0).physics({ type: "dynamic", shape: "sphere", radius: 0.5, mass: 1 }))
  );
  fromScene.step({ dt: 1 / 60, steps: 60 });
  fromScene.dispose();
}
```

| Members | What they do |
| --- | --- |
| `world`, `worldAsync` | Build an `AuraPhysicsWorldController` (`createBody`, `getBody`, `createCollider`, `createConstraint`, `createVehicleController`, `createCharacterController`, `bindNode`, `step`, `reset`, `raycast`, `sphereCast`, `contacts`, `debug`, `debugNodes`, `snapshot`, `dispose`). `world` needs the solver loaded; `worldAsync` loads it. |
| `worldFromScene`, `worldFromSceneAsync` | The same controller, populated from the `.physics({...})` declarations of a scene builder or snapshot. Bounds-collider models must sit at the scene root. |
| `box`, `sphere`, `capsule`, `plane`, `mesh`, `convexHull`, `heightfield`, `resolveShape` | Shape descriptors. |
| `body`, `collider`, `constraint`, `nodeSpec`, `sceneBinding` | Typed identity helpers for option objects. |
| `step`, `contacts`, `liveContactCount`, `raycast`, `sphereCast`, `debug`, `debugNodes`, `bindNode`, `unbindNode`, `dispose` | Function forms of the controller methods (`physics.step(world, dt)`). |

`world.createVehicleController(chassis, wheels)` is a Rapier raycast vehicle (wheel tuning, commands, brakes, grounded state); `world.createCharacterController(body, descriptor)` is a Rapier kinematic character (auto-step, slope limits, snap-to-ground, `move(desired)`). Both are rebuilt on `world.reset()`.

### Advanced solver builders

Each builder returns a scene node. Add it to the scene and the app steps it every frame, draws it, and collides it with the app's physics world.

- **Stepping.** You do not call `step`. If you call the builder's `step(dt)` inside `app.onFrame`, that replaces the automatic step for the frame, so older code is not stepped twice. `autoStep: false` turns the automatic step off. `physics.vehicle` is the exception: it needs driver input, so call its `step(dt, controls)` yourself.
- **Collision.** Particles, rope nodes, cloth and deformable vertices and fragments are pushed out of every non-sensor collider in `app.physics`. `coupling: { twoWay: true }` also pushes dynamic bodies back, with `particleMass` setting how hard. `coupling: { collide: false }` turns collision off. The solvers do not collide with each other. `physics.mpm` meets spheres, boxes and capsules inside its own step instead; see [below](#sand-snow-mud-and-wet-sand).
- **What is drawn.** `particleFluids`, `whitewater` and MPM are round particles (`points.stream`), so their node kind is `points`. `fluidSurface` is one mesh. `destructible` and `gpuAvbd` are groups of instanced blocks, one batch per material. Rope, cloth and deformables update their mesh in place, and a tear or snap swaps the topology. Nodes get a runtime id such as `aura-sim-cloth-1` unless you set one with `.runtime({ id })`.
- **GPU and CPU.** `gpuAvbd`, `mpm` and `deformable` run in WebGPU compute shaders and draw the frame they solve. Positions you read in JavaScript come from an asynchronous readback, so they lag by about a frame. On WebGL2 the same model runs on the CPU with a smaller budget (`PHYSICS_FX_CPU_FALLBACK`); if a WebGPU device fails, `PHYSICS_FX_GPU_FALLBACK` gives the reason. `particleFluids`, `fluidSurface`, `whitewater`, `destructible`, rope and cloth always solve on the CPU.

Particle fluid, rope, destructible, GPU AVBD, deformable, cloth and two-way coupling were captured on an Apple M6 Mac on WebGL2 and WebGPU for 6.5. For 6.7, MPM colliders, wet sand, mixed materials, automatic substeps, `fluidSurface` and `whitewater` were captured on an Apple M4 Mac on both backends ([evidence](../../evidence/gpu-verify/6.7.0/summary.json), cases in `examples/physics-fx-verify/`). `physics.shatter` and `physics.vehicle` have unit tests only, so capture your own route before claiming how they look. `physics.fluidSurface` and `physics.whitewater` stay `prototype`.

| Builder | Solver | Options and presets |
| --- | --- | --- |
| `physics.particleFluids(options)` | `PbfFluidSolver`: position-based fluids on a spatial hash | `mode`: `liquid`, `jelly`, `smoke` (`PBF_FLUID_MODES`); `maxParticles`, `bounds`, `viscosity`, `buoyancy`, `turbulence`. Builder: `step(dt)`, `emitBlock(center, counts)`. |
| `physics.destructible(options)` | `AvbdStructureSolver`: rigid blocks joined by breakable welds | `material`: `timber`, `brick`, `concrete`, `glass` (`AVBD_MATERIAL_NAMES`); `blocks` (for example from `buildBrickWallSpec(cols, rows)`), `welds`, `breakThreshold`. Builder: `step(dt)`, `applyImpulse`, `applyExplosion(center, radius, strength)`. |
| `physics.gpuAvbd(options)` | `GpuAvbdSolver`: the same structure solver with graph-colored WebGPU compute, CPU fallback | `solver`: `auto`, `gpu-avbd`, `cpu-avbd`; `material`, `blocks`, `welds`, `iterations`, `substeps`. |
| `physics.deformable(mesh, options)` | `NeuralDeformableSolver`: multigrid deformable mesh with SDF colliders | `mode`: `softbody`, `hairRods`, `tearingCloth` (`DEFORMABLE_MODES`); `weave`: `silk`, `linen`, `denim` (`CLOTH_WEAVE_PRESETS`); `tearThreshold`, `sdfColliders`, `resolution` (32 or 64), `pinnedIndices`. |
| `physics.fluidSurface(options)` (`prototype`) | `PbfFluidSolver` in `liquid` mode, drawn as a mesh through `ParticleSurfaceField` | `maxParticles`, `bounds`, `smoothingRadius`, `viscosity`, `restDensity`, `gravity`; `surface`, `maxUpdatesPerSecond`, `material`. Builder: `step(dt)`, `emitBlock(center, counts, spacing?)`, `solver`. |
| `physics.whitewater({ source })` (`prototype`) | `WhitewaterSolver`: spray, foam and bubbles for a particle fluid | `source` (required): a `fluidSurface` or `particleFluids` builder; `maxParticles`, `emission`, `lifetimeSeconds`, `trappedAir`, `waveCrest`, `kineticEnergy`, `seed`, `color`, `particleSize`. Builder: `step(dt)`, `solver`. |
| `physics.mpm(options)` | `MlsMpmSolver`: MLS-MPM continuum on WebGPU or CPU | `material`: `snow` (default), `sand`, `jelly`, `ink`, `mud`, `wet-sand` (`MLS_MPM_MATERIAL_NAMES`); `particles`, `cpuParticleCap`, `particleSize`, `gridResolution`, `bounds`, `substeps`, `boundaryMode`. Builder: `step(dt)`, `emitBlock`, `emitSphere`, `solver`. |
| `physics.shatter(mesh, options)` | `shatterMeshVoronoi`: Voronoi fracture into shard meshes | `impactPoint`, `shards`, `mode` (`voronoi-3d`, `voronoi-2.5d`), `impulse`, `seed`, `innerMaterial`, `outerMaterial`. Builder exposes `shards`. |
| `physics.rope(options)` | `XpbdRopeSystem`: XPBD rope with Bishop-frame tube skinning | `from`, `to`, `segments`, `style` (`XPBD_ROPE_STYLES`: `cable`, `chain`, `hose`, `vine`), `compliance`, `breakForce`, `pinStart`, `pinEnd`. Builder: `step(dt)`, `setPinPosition`, `breakEvents`, `currentTubeGeometry`. |
| `physics.vehicle(options)` | `PacejkaVehicleController`: 4-wheel raycast suspension with Pacejka tire forces | `pacejkaPreset`: `street`, `sport`, `rally`, `drift`; `surfaces`: `tarmac`, `gravel`, `grass`, `wet`; `chassis`, `suspensionTravel`. Builder: `step(dt, { throttle, brake, steer, handbrake?, reverse? }, groundRaycast?)`, `reset()`, `controller`. |

```ts
import { createAuraApp, physics, scene } from "@aura3d/engine";
import { buildBrickWallSpec } from "@aura3d/engine/physics";

const water = physics.particleFluids({ mode: "liquid", maxParticles: 4000, bounds: { min: [-2, 0, -2], max: [2, 3, 2] } });
water.emitBlock([0, 1.5, 0], [12, 12, 12]);
const wall = physics.destructible({ material: "brick", blocks: buildBrickWallSpec(6, 5), position: [4, 0, 0] });
const rope = physics.rope({ from: [-3, 3, 0], to: [-1, 3, 0], segments: 24, style: "cable", pinStart: true });
const car = physics.vehicle({ pacejkaPreset: "rally", surfaces: ["gravel", "tarmac"] });

const app = createAuraApp("#stage", { scene: scene().add(water).add(wall).add(rope).add(car) });
app.onFrame(({ dt }) => {
  car.step(dt, { throttle: 0.6, brake: 0, steer: 0 }); // the other three step themselves
});
wall.applyExplosion([4, 1, 0], 1.5, 12);
```

#### Sand, snow, mud and wet sand

`physics.mpm` simulates material that piles up, packs and flows. This example rolls a ball through a block of wet sand with snow on top:

```ts
import { createAuraApp, lights, physics, primitives, scene } from "@aura3d/engine";

const bed = physics.mpm({ material: "wet-sand", particles: 4608, cpuParticleCap: 4608, substeps: "auto" });
bed.emitBlock([0, 1, 0], [16, 16, 16]);
bed.emitBlock([0, 2.5, 0], [8, 8, 8], undefined, undefined, "snow"); // spacing and velocity keep their defaults

const app = createAuraApp("#stage", {
  scene: scene()
    .add(lights.sun({ elevationDeg: 40, intensity: 3 }))
    .add(bed)
    .add(primitives.sphere({ name: "roller", size: [0.8, 0.8, 0.8] }).position(-1.6, 0.5, 0).runtime({ id: "roller" })
      .physics({ type: "kinematic", shape: "sphere", radius: 0.4, friction: 0.8 }))
});

async function start(): Promise<void> {
  await app.ready();
  const body = app.physics.bodies.require("roller");
  const node = app.nodes.require("roller");
  let x = -1.6;
  app.onFrame(({ dt }) => {
    x = Math.min(1.6, x + dt * 0.8);
    body.setPosition([x, 0.5, 0]);
    node.setPosition(x, 0.5, 0);
  });
}
void start();
```

- **Colliders.** Spheres, boxes and capsules that reach `bounds` push and drag the material inside the solver, on WebGPU and on the CPU. Each uses its own `friction` (default 0.5) and the motion of its body. A kinematic body's speed comes from how far it moved since the last frame; a jump longer than the longest side of `bounds` counts as no motion, so a teleport does not throw material.
- **What still runs after the step.** The solver takes the first 16 colliders. Planes, hulls, meshes and heightfields in reach, or more than 16 colliders, also need a pass that corrects the particles after the step. `coupling: { twoWay: true }` uses only that pass, because it applies the push on the bodies. On WebGPU the pass works from the latest readback, so it lags. The bottom of `bounds` is already a floor; if you add your own, use a box rather than a plane to stay inside the solver.
- **Thin colliders can leak.** A collider thinner than about 1.5 grid cells can let material through. With the default 4-unit `bounds` and `gridResolution` 20 a cell is 0.25 units (`solver.dx`), so the limit is about 0.4. Raise `gridResolution` (8 to 128), shrink `bounds` or thicken the collider.
- **Materials.** `"wet-sand"` has cohesion, so a column of it keeps more of its height than dry `"sand"`. The last argument of `emitBlock` and `emitSphere` picks a material for those particles, so one simulation can hold several. Each material draws in its own colour. `color` paints only the node's own material; the others keep their default colour. Separate nodes do not touch each other, so put materials that should meet in one node.
- **Particle count.** Until a WebGPU device is attached, which happens after the app mounts, the solver holds at most `cpuParticleCap` particles (default 4096, at most 8192). `emitBlock` and `emitSphere` return how many particles they added; a smaller number than you asked for means it was full. To fill a larger WebGPU simulation, emit after the first frame.
- **Substeps.** The default is a fixed 4 per step. `substeps: "auto"` picks 1 to 32 from the cell size, the stiffness of the materials and the fastest particle or collider. The CPU fallback runs at most 2 either way; when a WebGPU device arrives later, the solver goes back to your setting. The builder's `step(dt)` and `solver.step(dt)` return the number used as `substeps`.
- **Slow motion instead of blowing up.** With `"auto"`, when the CPU fallback or `setSolverBudget` allows fewer substeps than the materials need, the step covers less time. The simulation then runs in slow motion but stays stable. `advancedSeconds` in the step result is the time covered. A fixed count always covers the whole step (up to 0.04 seconds), so on WebGL2, where it drops to 2, mud can stay restless. Use `substeps: "auto"` for mud there.

Measured for 6.7 ([evidence](../../evidence/gpu-verify/6.7.0/summary.json)) on two machines: a virtualised Apple M4 Mac (headless Chrome 159, Metal) and an NVIDIA L40S (headless Chromium 150, Linux, Vulkan).

| Case | Result |
| --- | --- |
| A kinematic wheel of 13 capsules driven for 10 simulated seconds through 50,000 sand particles, WebGPU, both machines | No particle was more than 5 mm inside the wheel in any of 20 checks. With colliders off, 475 to 778 particles were inside. |
| Median time to step and submit a frame of that case, WebGPU, M4 | 9.1 ms with colliders, 9.4 ms without, so no measurable cost |
| Sand columns 0.975 m tall, 1.5 simulated seconds after release, WebGPU, M4 | Wet sand stood 0.63 m tall, dry sand 0.14 m |
| `substeps: "auto"`, WebGPU, both machines | 9 at rest, up to 18 with a fast collider |

These numbers belong to these scenes and machines. On WebGL2 the solver runs on the CPU with fewer particles and at most 2 substeps. In a unit test on the CPU, a box was dragged through about 2,200 mud particles on a 20-cell grid with `"auto"` capped at 2 substeps. The mud ran at about 46% of real speed and settled: about 0.02 to 0.03 m/s of motion was left after 5 simulated seconds, against 0.134 m/s when the capped substeps still covered the whole frame.

#### Liquid surface and whitewater (prototype)

`physics.fluidSurface` runs the liquid solver of `particleFluids` and draws it as one mesh. `physics.whitewater` adds spray, foam and bubbles where fast liquid traps air or forms a crest.

```ts
import { createAuraApp, lights, physics, scene } from "@aura3d/engine";

const water = physics.fluidSurface({ position: [0, 0.2, 0] });
water.emitBlock([-0.4, 1, 0], [8, 16, 8]);
const spray = physics.whitewater({ source: water, position: [0, 0.2, 0] });

createAuraApp("#stage", {
  scene: scene().add(lights.sun({ elevationDeg: 40, intensity: 3 })).add(water).add(spray)
});
```

- **For small scenes.** Both the simulation and the meshing run on the CPU, on WebGPU and WebGL2 alike. The default is 1,024 particles in a 2 x 2 x 2 container with a `smoothingRadius` of 0.22. A larger container needs more particles or a larger `smoothingRadius`, or the liquid settles too thin to look smooth.
- **Detail.** `surface.resolution` is the number of grid cells on the longest side (16 to 96, default 32). Sheets and strands thinner than about one cell are lost. Small separate drops are rounded, so they do not look faceted. Tighter `bounds` give finer detail. The grid grows with the cube of `resolution`.
- **Updates.** The solver steps every frame. The mesh is rebuilt at most `maxUpdatesPerSecond` times a second (default 30), and not at all while the liquid rests.
- **Look.** The default material is clear water with transmission. In a scene without an environment it also brings the studio softbox environment, because clear water needs something to reflect. Pass `material` to replace it. Faint noise can remain in the reflections on curved water.
- **Whitewater** reads the `source` and never steps or changes it. Add it to the scene after the liquid and give both the same `position`. Calm water emits nothing. The thresholds suit liquid moving at 1 to 5 units per second; for slower scenes lower `kineticEnergy` and `trappedAir`. `maxParticles` defaults to 4096 (at most 65,536), and the same `seed` and steps give the same particles.

## Geometry queries without a world

`createMeshSurfaceQuery` (root export) builds a BVH over indexed triangles and answers `sampleHeight`, `sampleNormal`, `sampleGrip` and `sample` per point, cached per cell. Use it to ground characters or vehicles on a mesh instead of a hand-written height function. For racing routes, `game.racingSceneBinding(...).vehicleSurface()` does this against the track asset.

```ts
import { createMeshSurfaceQuery } from "@aura3d/engine";

const surface = createMeshSurfaceQuery({
  positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]),
  indices: new Uint32Array([0, 1, 2])
});
const height = surface.sampleHeight(0.25, 0.25);
```

The solver package adds `buildMeshBVH`, `raycastMesh`, `raycastCollider`, `sphereCastCollider`, `timeOfImpact`, signed-distance fields (`bakeMeshToSdf3D`, `sampleSdf3D`), and mesh slicing (`sliceMeshByPlane`). See the [solver package reference](../physics/runtime.md).

## Rapier adapter: `@aura3d/physics-rapier`

Use the adapter when you want Rapier's own model directly, typed by Aura3D, with no scene binding:

```ts
import { createRapierPhysics } from "@aura3d/physics-rapier";

async function main(): Promise<void> {
  const world = await createRapierPhysics({ gravity: [0, -9.81, 0] });
  world.createBody({ type: "fixed", shape: { kind: "box", halfExtents: [10, 0.5, 10] } });
  const ball = world.createBody({ position: [0, 4, 0], shape: { kind: "sphere", radius: 0.5 } });
  world.step(1 / 60);
  console.log(ball.position());
  world.dispose();
}
void main();
```

It exports `createRapierPhysics` (async), `createRapierPhysicsSync` (after `ensurePhysics()`), `createCollidersFromSidecar` (colliders from a generated `.collision.glb` sidecar), `getPhysicsBackendStatus`, `PHYSICS_BACKEND_MISSING`, `PHYSICS_BACKEND_INSTALL_COMMAND`, `PhysicsBackendMissingError`, `ensurePhysics`, `physicsLoadMode` and `physicsInitMode`. The `/runtime` subpath has the same exports minus the sidecar loader, so it does not pull in glTF parsing. Full API: [packages/physics-rapier/README.md](../../packages/physics-rapier/README.md).

## Navigation

Navmesh baking, path queries and Detour crowds come from the optional `@aura3d/navigation-recast` package (backed by `recast-navigation@0.43.1`, an optional peer of `@aura3d/engine`). The root `navigation` namespace loads it on first use:

```ts
import { navigation } from "@aura3d/engine";

const positions = [-10, 0, -10, 10, 0, -10, 10, 0, 10, -10, 0, 10];
const indices = [0, 2, 1, 0, 3, 2];

async function route(): Promise<void> {
  if (!(await navigation.isAvailable())) return; // package not installed
  const mesh = await navigation.bake({ positions, indices });
  const result = navigation.path(mesh, [-8, 0, -8], [8, 0, 8]);
  console.log(result.success, result.points);
  navigation.dispose(mesh);
}
void route();
```

`navigation.bake` fails with a message naming the missing package when it is not installed; it never returns a fake navmesh. For crowds, tile-cache obstacles, serialization and importing a baked navmesh asset, use the package directly: [packages/navigation-recast/README.md](../../packages/navigation-recast/README.md).

## Boundary

- Claims about collision, joints, character or vehicle behaviour must name the API and the test or route evidence behind them. Collision on the root API has the receipt above; joints are covered by `tests/unit/physics/public-joints.test.ts`; Rapier vehicles and characters by `tests/unit/physics/native-vehicle-maturity.test.ts` and `tests/unit/physics/physical-controllers.test.ts`.

## Current Limits

- CCD is opt-in (`continuousCollision`) and uses adaptive substeps; `timeOfImpact` sweeps world AABBs and ignores rotation. The substep count follows the fastest awake body and the smallest collider in the world (`motionThreshold` times that size per substep), so one fast or endlessly falling body makes every step expensive: set `maxSubSteps` with `onSubstepLimit: "clamp"` for a frame-time bound, and read `lastRequiredSubSteps` in the backend diagnostics.
- To take a body out of play without removing it, move it away and call `sleep()`: it stays where you put it until something moving touches it or you call `wake()`. Space parked bodies so they do not overlap.
- `game.racing` and the other genre kits are authored-unit arcade motion, not rigid-body vehicles. For physical vehicles use `world.createVehicleController` (Rapier) or `physics.vehicle` (Pacejka).
- The advanced solver builders collide with Rapier colliders but not with each other. Two-way pushing is approximate: it applies impulses at contact points after the solver's step and is off by default.
- `physics.mpm` can leak through a collider thinner than about 1.5 grid cells. `physics.fluidSurface` simulates and meshes on the CPU and is for small scenes.
- No claim of solver parity with another engine is made.

## Related

- [Solver package reference](../physics/runtime.md): module map of `@aura3d/engine/physics`, `/physics/solverless`, `/physics/world`.
- [packages/physics/README.md](../../packages/physics/README.md), [packages/physics-rapier/README.md](../../packages/physics-rapier/README.md), [packages/navigation-recast/README.md](../../packages/navigation-recast/README.md).
- [Build a browser game](../guides/build-a-browser-game.md) for genre kits and kinematic game motion.
