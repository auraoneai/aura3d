# Step s07-geometry: what changes for existing games and apps

## The cone primitive is half as wide as before (the one visible change in this step)

The unit cone now has a base radius of 0.5, the same as the unit cylinder and sphere. Before, it had a
base radius of 1, so a cone was drawn twice as wide as its `size`, its `scale` or its neighbours. The
height (1) and the apex direction (+Y) are unchanged. This applies to every way of building the builtin
cone: `primitives.cone`, `instances.cone`, `batched.mesh().addGeometry("cone")` and
`instances.mesh("cone", ...)`.

What you see: a cone that does not pass `params.radius` is drawn at half its former width and depth.
A cone that passes `params.radius` (or `params.radiusBottom`) is unchanged.

Framing (`camera.frame`, `worldBoundsOfNodes`), ray queries and derived physics colliders already
treated a cone as a 1 x 1 x 1 shape. They were too small for the old mesh and match the new one, so
none of them moves.

To keep the old look, add `radius: 1` to the cone's `params`. That is the whole change:

```ts
// before: drawn 3.6 wide, 2.2 tall
instances.cone({ name: "canopies", size: [1.8, 2.2, 1.8], transforms, params: { radialSegments: 7 } });

// after, same picture as before
instances.cone({ name: "canopies", size: [1.8, 2.2, 1.8], transforms, params: { radius: 1, radialSegments: 7 } });

// after, the corrected size: 1.8 wide, 2.2 tall
instances.cone({ name: "canopies", size: [1.8, 2.2, 1.8], transforms, params: { radialSegments: 7 } });
```

```ts
primitives.cone({ name: "roof", size: [2, 3, 2] });                        // now 2 wide (was 4)
primitives.cone({ name: "roof", size: [2, 3, 2], params: { radius: 1 } }); // 4 wide, the old look
```

For a batched or `instances.mesh` cone, pass the primitive with params (new input form):

```ts
const wide = mesh.addGeometry({ primitive: "cone", params: { radius: 1 } }); // was: mesh.addGeometry("cone")
```

Code that compensated for the old size (for example `params: { radius: 0.5 }`, or a `size` halved by
hand) can drop the compensation. `params: { radius: 0.5 }` is harmless: it is now the default.

### Call sites under `apps/` and `examples/`

Found with a read-only search; none of these files was edited. 17 call sites in 12 files reach the
builtin cone: 15 direct `primitives.cone(` / `instances.cone(` calls, one use of `primitives.cone` as a
factory value and one dynamic `instances[shape]` dispatch.

Changed look (7 call sites in 5 apps). Each one has no `params.radius`, so its cones become half as
wide. Add `radius: 1` to `params` to restore them:

| Call site | Node | Note |
|---|---|---|
| `apps/showcase-patrol-wing/src/scene.ts:265` | `instances.cone` "grass-blades" | has `params: { radialSegments: 3 }` |
| `apps/showcase-patrol-wing/src/world.ts:240` | `instances.cone` "pine-tiers-dark" | has `params: { radialSegments: 7 }` |
| `apps/showcase-patrol-wing/src/world.ts:241` | `instances.cone` "pine-tiers-light" | has `params: { radialSegments: 7 }` |
| `apps/showcase-number-surge/src/world.ts:467` | `instances.cone` "gate-good-caps" | `size: [0.55, 0.34, 0.22]`, no params |
| `apps/showcase-shape-shift-sprint/src/world.ts:386` | `primitives.cone` "morph-preview-2" | `size: [0.34, 0.38, 0.34]`, no params |
| `apps/showcase-iron-crown/src/game/backdrop.ts:54` | `primitives.cone` used as the factory of `layer(...)`; the cone layer is "bd-himalayan-monastery-caps" (`backdrop.ts:232`) | instanced snow caps, no params |
| `apps/showcase-aura-links-3d/src/main.ts:602` | `instances[l.shape]` with `shape: "cone"` from the "tufts" layer (`src/game/groundCover.ts:66`) | grass tufts of five course themes when the Idol art set is off |

Unchanged (10 call sites):

| Call site | Why it does not change |
|---|---|
| `apps/showcase-aura-hoops-3d/src/art/proceduralModels.ts:1128` and `:1487` | explicit `params.radius` (2.15, 1.85) |
| `examples/last-train-port/art/proceduralModels.ts:2169` and `:2178` | explicit `params.radius` 3.8 |
| `examples/last-train-port/idolModels.ts:422` | explicit `params.radius` 3.8 |
| `examples/saiyan-snake-way-port/world.ts:575` | explicit `params.radius` |
| `examples/saiyan-snake-way-port/world.ts:697` | explicit `params.radius` 1 |
| `apps/veer-wonder-world/src/scenes/worlds.ts:248` | `primitiveParams()` in `stand-ins.ts:184` already passes `radius: 0.5` for cones; that line is now redundant |
| `apps/showcase-patrol-wing/src/structures.ts:454` (windsock) and `:497` (drone nose) | both go through the app's own `bakeStatic`, which replaces the engine cone with a mesh it builds itself at radius 1 (`src/bake.ts:258`). Read from the code, not run. |

Stale comments those apps now carry (not edited): `apps/showcase-patrol-wing/src/bake.ts:9` and
`apps/veer-wonder-world/src/scenes/stand-ins.ts:172` both say the engine cone has radius 1.

Not cone primitives, despite the word: `apps/showcase-pips-big-leap/src/game/diorama.ts:878-879`
(`primitive: "cone"` is a label, the mesh is `instances.custom`), `examples/ninja-runner-port`
(`shape: "cone"` builds its own mesh), `apps/showcase-splat-turf/src/world.ts:499` (a particle emitter
shape) and `apps/showcase-shape-shift-sprint/src/meshes.ts` (its own player mesh).

### Engine code that draws a cone for you

- `prefabs.objectiveMarker({ arrow: true })` keeps its arrow width: the prefab now passes
  `params: { radius: 1 }` itself. No app under `apps/` or `examples/` turns the arrow on.
- The volumetric light beam and the CLI's procedural "tree" recipe pass an explicit radius and are
  unchanged.

## New: a batched or instanced-mesh geometry can carry primitive params

`batched.mesh().addGeometry(...)` and `instances.mesh(...)` took a builtin primitive only by name, so
its shape could not be changed. They now also accept `{ primitive, params }`. Nothing changes for
existing calls.

```ts
// before: default shape only
const id = mesh.addGeometry("cone");

// after: any generator parameter
const id = mesh.addGeometry({ primitive: "cone", params: { radius: 0.3, height: 2, radialSegments: 6 } });
```

## New: named vertex attributes and partial uploads on `Geometry`

Nothing changes for existing apps: every method below is new, and existing geometry, buffers and
uploads behave as before (a plain `VertexBuffer` write still uploads one range from the first changed
byte to the last).

What is now possible without a workaround, on the `Geometry` object from `@aura3d/engine/renderer`:

```ts
// before: rebuild the vertex buffer, or write bytes by hand with offsets you computed yourself
const vertices = geometry.vertexBuffer;
vertices.setAttribute(2, "position", [0, 0.8, 0]);

// after: named attributes, with only the changed bytes uploaded
const position = geometry.getAttribute("position")!;
position.setXYZ(2, 0, 0.8, 0);                 // uploads 12 bytes
geometry.setAttribute("heat", { data: new Float32Array(count), itemSize: 1 }); // add an attribute later
geometry.deleteAttribute("heat");
geometry.computeVertexNormals().computeTangents();
geometry.translate(0, 1, 0).rotateY(0.5).scale(2, 2, 2);
const merged = Geometry.merge([a, b], { useGroups: true });
```

Two writes far apart in one buffer now upload as two small ranges when they go through an attribute
(`setXYZ`, `set`, `addUpdateRange`). Before, the only tracking was one range per buffer, so moving the
first and the last vertex of a 1000-vertex buffer uploaded all 12,000 bytes; it now uploads 24.

For scenes built from geometry descriptions, the `geometry` namespace gained `translate`, `scale`,
`rotate`, `center`, `computeBoundingSphere`, `computeTangents`, `fromPoints`, `addGroup`,
`clearGroups` and `setDrawRange`:

```ts
// before
const moved = geometry.applyMatrix4(spec, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 2, 0, 1]);

// after
const moved = geometry.translate(spec, [0, 2, 0]);
```

`geometry.applyMatrix4` still works.

## New: scene-graph queries on nodes

Nothing changes for existing apps. Every method is new, and no existing default or behaviour moved.

On a mounted node (`app.nodes.require(id)`), these are now available without hand-written matrix code:

```ts
// before: aim a node by computing Euler angles yourself
const dx = target[0] - node.position[0], dz = target[2] - node.position[2];
node.setRotation(0, Math.atan2(-dx, -dz), 0);   // yaw only, and wrong under a rotated parent

// after
node.lookAt?.(target);                           // any direction, parent rotation accounted for
const facing = node.getWorldDirection?.();
const tip = node.localToWorld?.([0, 0, -1]);
const wheel = car.getObjectByName?.("wheel");    // search one sub-tree, not the whole scene
const exit = level.getObjectByProperty?.("role", "exit");
car.traverseVisible?.((child) => { /* hidden sub-trees are skipped */ });
```

The new handle methods are optional members (`lookAt?.(...)`), like the other optional handle
members, so code that builds its own handle objects keeps compiling.

`node.lookAt` on a handle points the node's local -Z at the target. That is the same axis the existing
`lookAt` node option uses, so `primitives.cone({ lookAt: p })` and `handle.lookAt(p)` agree.

For code that uses the scene-node classes directly (`Group`, `Mesh`, cameras, lights from
`@aura3d/engine/renderer`), the nodes gained `lookAt`, `getObjectByName`, `getObjectById`,
`getObjectByProperty`, `getObjectsByProperty`, `traverseVisible`, `traverseAncestors`,
`getWorldPosition`, `getWorldQuaternion`, `getWorldScale`, `getWorldDirection`, `localToWorld`,
`worldToLocal`, `rotateX` / `rotateY` / `rotateZ` / `rotateOnAxis`, `translateX` / `translateY` /
`translateZ` / `translateOnAxis`, `detach`, `copy`, `toJSON` and the `onAfterRender` hook.

One thing to know if you subclass `SceneNode`: a subclass that already defines a member with one of
those names now overrides the new method. None of the classes in this repository does.

`@aura3d/engine/renderer` also exports `VertexBuffer`, `VertexFormat`, `IndexBuffer` and
`MockRenderDevice` now, so a geometry can be built from buffers and its uploads checked without
importing `@aura3d/rendering`.

## New: picking lines, points and sprites

Nothing changes for existing apps. `raycast` returns exactly what it did unless one of three new
options is passed, and each of them only adds hits.

```ts
// before: lines, points and sprites could not be picked; a game kept its own list of segment
// endpoints and did the distance maths by hand.

// after
const hits = raycast({ camera: view, ndc }, {
  handles,                    // or nodes: [...]
  mode: "mesh",
  lineThreshold: 0.05,        // world units; lines are tested only when this is set
  pointsThreshold: 0.05,      // world units; points are tested only when this is set
  spriteCamera: view          // the camera the frame was drawn with; sprites are tested only when set
});
// hit.index: the segment or point; hit.distanceToRay; hit.pointOnObject; hit.uv for a sprite
```

To make a threshold feel like a pixel distance, multiply the pixel count by
`2 * depth * tan(fov / 2) / viewportHeight`.

`SceneQueryHit` gained three optional fields (`index`, `distanceToRay`, `pointOnObject`). Code that
builds `SceneQueryHit` objects by hand keeps compiling.

## Fixed spec: `tests/browser/parity-lines.spec.ts`

No engine change. Worth knowing if a game draws large attenuated points: since commit `87e19574e`
(2026-10-26) an attenuated point is capped at 12% of the render-target height, so `points({ size, sizeAttenuation: true })` with
a size that asks for more than that draws every such point at the cap, near or far. Use a smaller
`size`, or `sizeAttenuation: false` for a fixed pixel size (capped at 256 px).

## New: replace and delete geometries in a batched mesh

Nothing changes for existing apps. `addGeometry`, `addInstance` and the per-instance methods behave
as before for a batch that never deletes a geometry.

```ts
// before: a batch could only grow. To retire a prop type you hid its instances one by one and its
// vertex data stayed in the batch for the rest of the level.

// after
props.deleteGeometry(barrel);          // removes the geometry and every instance that uses it
props.setGeometryAt(crate, "sphere");  // swap a prop's shape in place (a damaged or LOD variant)
props.getGeometryRangeAt(crate);       // { vertexStart, vertexCount, indexStart, indexCount, start, count }
props.optimize();                      // repack now (loading screen) instead of on the next frame
```

Two things to know if a game already reads a batch's internals:

- After `deleteGeometry`, `addGeometry` returns the lowest free id, not always the next number. Code
  that assumed ids only ever grow should use the returned id.
- `batch.state.geometries` can now hold `undefined` at a deleted id. Use `batch.geometryCount` for the
  number of geometries instead of `batch.state.geometries.length`.

## New: `ShapePath` and the interpolation helpers

Nothing changes for existing apps. Two additions to `@aura3d/engine/math`:

```ts
import { CatmullRom, CubicBezier, QuadraticBezier, ShapePath } from "@aura3d/engine/math";

// A logo or glyph made of several outlines and holes, without sorting them by hand:
const path = new ShapePath();
path.moveTo(0, 0).lineTo(0, 4).lineTo(3, 4).lineTo(3, 0).lineTo(0, 0);   // outline, clockwise
path.moveTo(1, 1).lineTo(2, 1).lineTo(2, 3).lineTo(1, 3).lineTo(1, 1);   // hole, the other way
const [shape] = path.toShapes();
primitives.extrude({ params: { shape, depth: 0.5, bevelEnabled: false } });
```

`CatmullRom`, `QuadraticBezier` and `CubicBezier` are new top-level names in `@aura3d/engine/math`
(and `@aura3d/math`). A file that does `import * as M from "@aura3d/engine/math"` and also defines
its own function with one of those names is unaffected; a file that star-re-exports the module next
to its own same-named export would now get a duplicate-export error. No file in this repository does.
