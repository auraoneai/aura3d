# Geometry and scene graph

This page covers the geometry and scene-graph capabilities added for parity with three.js r187.
Builders come from `@aura3d/engine`. Unless a section says otherwise, an existing default behaves
exactly as it did before.

## Cone primitive

`primitives.cone` and `instances.cone` build a cone with its apex on +Y. The cone is unit-sized, like
the cylinder and the sphere: base diameter 1 and height 1. A node `size` (or an instance `scale`)
therefore reads as width, height and depth, and a cone fills the same box as a cylinder of that size.

```ts
import { instances, material, primitives, scene } from "@aura3d/engine";

const village = scene()
  // 2 wide, 3 tall, 2 deep.
  .add(primitives.cone({ name: "roof", size: [2, 3, 2], position: [0, 3.5, 0], material: material.pbr({ color: "#a8482f" }) }))
  // One draw call; each canopy is 1.8 across and 2.2 tall before its own scale.
  .add(instances.cone({
    name: "canopies",
    size: [1.8, 2.2, 1.8],
    transforms: [{ position: [6, 2.1, 0] }, { position: [9, 2.1, -3], scale: 1.3 }],
    material: material.pbr({ color: "#2f6b34", roughness: 0.9 })
  }));
```

`params` sets the shape of the mesh itself. The fields match the arguments of three.js
`ConeGeometry`. For the same values the positions, normals, UVs and indices equal the ones three.js
produces (compared against buffers recorded from three.js 0.185.1 in
`tests/unit/aura3d-cli/migrate-three-fidelity.test.ts`):

| Field | Default | Meaning |
|---|---|---|
| `radius` | 0.5 | Base radius. three.js defaults to 1. |
| `height` | 1 | Height along Y, centred on the origin. |
| `radialSegments` | 32 | Sides around the axis (halved on the low quality tier when not set). |
| `heightSegments` | 1 | Rows along the height. |
| `openEnded` | `false` | Leave out the base cap. |
| `thetaStart`, `thetaLength` | 0, 2π | Partial sweep around the axis. |

```ts
import { primitives } from "@aura3d/engine";

// A six-sided open cone, 0.6 across and 2 tall, built at those dimensions (no `size` needed).
const spike = primitives.cone({ name: "spike", params: { radius: 0.3, height: 2, radialSegments: 6, openEnded: true } });
```

### Cones were twice as wide before

The base radius used to default to 1, so a cone was drawn twice as wide as its `size`. To keep that
look in an existing scene, add `radius: 1` to the cone's `params`:

```ts
import { instances, primitives } from "@aura3d/engine";

const transforms = [{ position: [0, 2.1, 0] as const }];

primitives.cone({ name: "roof", size: [2, 3, 2], params: { radius: 1 } });                       // 4 wide, as before
instances.cone({ name: "canopies", size: [1.8, 2.2, 1.8], params: { radius: 1 }, transforms }); // 3.6 wide, as before
```

When porting from three.js, write the radius whenever the three.js call relied on its default:
`new ConeGeometry()` is `primitives.cone({ params: { radius: 1 } })`.

Framing, ray queries and derived physics colliders treat a cone as its `size` box, which now matches
what is drawn. A cone with `params.radius` above 0.5 is drawn wider than that box, as before.

### Cones in a batched or instanced mesh

`batched.mesh().addGeometry` and `instances.mesh` accept a builtin primitive by name (its default
shape) or as `{ primitive, params }`:

```ts
import { batched, instances, material } from "@aura3d/engine";

const props = batched.mesh({ maxInstances: 16, material: material.pbr({ color: "#ffffff" }) });
const cone = props.addGeometry("cone");                                                           // unit cone
const marker = props.addGeometry({ primitive: "cone", params: { radius: 0.2, height: 0.6, radialSegments: 8 } });
props.addInstance(cone);
props.addInstance(marker);

const wideCones = instances.mesh({ primitive: "cone", params: { radius: 1 } }, material.pbr({ color: "#2f6b34" }), 100);
```

The cone is checked on the WebGL2 and the WebGPU backend with software rendering
(`tests/browser/parity-cone-unit-size.spec.ts`, `tests/browser/parity-cone-unit-size-webgpu.spec.ts`).

## Geometry attributes

There are two levels, and both are covered below:

- A **geometry description** (`geometry.define({...})`) is plain data handed to `geometry.custom`. The
  `geometry.*` functions return a new description and never change their input. Use this to build a
  scene.
- The **`Geometry` object** is what the renderer draws. It is exported from `@aura3d/engine/renderer`.
  Its methods change the geometry in place and upload only what
  changed. Use this when you render with `Renderer` directly or need per-frame control of vertex data.

The `Geometry` methods work on the WebGL2 and the WebGPU backend.

### Read and write a named attribute

`geometry.getAttribute(name)` returns a view of one attribute. Builtin names are `position`, `normal`,
`uv`, `uv1`, `tangent`, `color`, `joints` and `weights`. Any other name is a custom attribute that a
shader reads by that name.

```ts
import { Geometry } from "@aura3d/engine/renderer";

const quad = Geometry.litPlane({ textured: true });
console.log(quad.attributeNames);            // ["position", "normal", "tangent", "uv", "uv1"]
console.log(quad.hasAttribute("color"));      // false

const position = quad.getAttribute("position")!;
console.log(position.count, position.itemSize, position.type); // 4 3 "float32"
console.log(position.getX(0), position.getY(0), position.getZ(0));

position.setXYZ(0, -0.5, 0.25, -0.5);         // one element
position.set([0.5, 0.25, -0.5, 0.5, 0, 0.5], 1); // two elements starting at element 1
const packed = position.toArray();            // Float32Array, itemSize values per element
quad.computeBoundingBox();                    // bounds are recomputed when you ask
```

Values are the ones the shader sees. A normalized integer attribute reads and writes 0..1 (or -1..1),
and a write outside the storage range saturates:

```ts
import { Geometry } from "@aura3d/engine/renderer";

const triangle = Geometry.triangle();
triangle.setAttribute("color", { data: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]), itemSize: 4, normalized: true });
const color = triangle.getAttribute("color")!;
color.setXYZW(2, 1, 1, 0, 1);  // stored as 255, 255, 0, 255
console.log(color.getX(2));     // 1
```

### Add, replace and delete attributes

```ts
import { Geometry } from "@aura3d/engine/renderer";

const geometry = Geometry.triangle();
geometry.setAttribute("color", { data: new Float32Array([1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1]), itemSize: 4 });
geometry.setAttribute("heat", { data: new Float32Array([0, 0.5, 1]), itemSize: 1 }); // custom, read as `heat`
geometry.setAttribute("heat", { data: new Float32Array([1, 1, 0]), itemSize: 1 });   // same shape: rewritten in place
geometry.deleteAttribute("heat");                                                   // true
```

The typed array you pass selects the storage: `Float32Array`, `Int8Array`, `Uint8Array`,
`Uint8ClampedArray` (stored as unsigned bytes), `Int16Array`, `Uint16Array`, `Int32Array` or
`Uint32Array`. A plain number array is stored as 32-bit float. `normalized: true` makes integer storage
read as 0..1 or -1..1; `integer: true` passes it to the shader as an integer.

The per-vertex attributes of a geometry share one interleaved buffer. Adding an attribute, or replacing
one with a different item size or type, lays that buffer out again; replacing one with the same shape
rewrites it in place. A geometry that shares its buffers with another one copies them before the first
write, so the other geometry is unaffected. `position` cannot be deleted. A geometry can carry up to 11
custom attributes.

`attribute.interleaved`, `attribute.stride`, `attribute.offset` and `attribute.buffer` describe where
the attribute sits in its buffer, for code that writes the bytes directly.

### Dynamic updates: only the changed bytes are uploaded

A write through an attribute marks exactly the bytes it touched. The next draw uploads those bytes and
nothing else. Writes to separate parts of a buffer upload as separate ranges (up to 32 per buffer per
upload; beyond that, one range from the first changed byte to the last).

```ts
import { Geometry } from "@aura3d/engine/renderer";

const cloud = Geometry.points(Array.from({ length: 1000 }, (_, i) => [i * 0.01, 0, 0] as const)); // 1000 points
const position = cloud.getAttribute("position")!;

// Each frame: move two points. 24 bytes are uploaded, in two writes.
position.setXYZ(0, 1, 2, 3);
position.setXYZ(999, 4, 5, 6);
```

If you write the buffer's bytes yourself, say which elements changed, or mark the whole attribute:

```ts
import { Geometry } from "@aura3d/engine/renderer";

const cloud = Geometry.points(Array.from({ length: 1000 }, (_, i) => [i * 0.01, 0, 0] as const));
const position = cloud.getAttribute("position")!;
// Write elements 100..109 directly. `stride` and `offset` are in bytes; this buffer holds floats only.
const floats = new Float32Array(position.buffer.data);
for (let element = 100; element < 110; element += 1) floats[(element * position.stride + position.offset) / 4 + 1] = 1; // y
position.addUpdateRange(100, 10);                         // upload those ten elements
position.needsUpdate = true;                              // or: upload the whole attribute
```

`device.getBufferUploadStats()` reports what a device has uploaded after allocation, so a test or a
profiler can check it: `vertexBytes` and `vertexUpdates` for vertex buffers, `indexBytes` and
`indexUpdates` for index buffers, and `bytes` and `updates` for every buffer (a renderer also rewrites
its uniform buffers each frame).

```ts
import { Geometry, MockRenderDevice } from "@aura3d/engine/renderer";

const device = new MockRenderDevice();
const geometry = Geometry.triangle();
geometry.uploadVertexBuffers(device);
geometry.getAttribute("position")!.setXYZ(2, 0, 0.8, 0);
geometry.uploadVertexBuffers(device);
console.log(device.getBufferUploadStats().vertexBytes); // 12
```

A usage hint tells the device how often a buffer changes. It applies when the buffer is next allocated
and never changes what is drawn. WebGL2 maps it to `STATIC_DRAW`, `DYNAMIC_DRAW` (the default) or
`STREAM_DRAW`; WebGPU has no equivalent and ignores it.

```ts
import { Geometry } from "@aura3d/engine/renderer";

const geometry = Geometry.triangle();
geometry.getAttribute("position")!.setUsage("stream"); // rewritten every frame
console.log(geometry.getAttribute("position")!.usage);  // "stream"
```

### Per-instance attributes

`instanced: true` makes an attribute advance once per drawn instance instead of once per vertex.
`meshPerAttribute: n` advances it once every `n` instances. Per-instance attributes with the same
element count and step share one interleaved buffer, separate from the vertex buffer.

```ts
import { Geometry } from "@aura3d/engine/renderer";

const blade = Geometry.triangle();
blade.setAttribute("instanceOffset", { data: new Float32Array(300), itemSize: 3, instanced: true }); // 100 instances
blade.setAttribute("instanceTint", { data: new Uint8Array(400), itemSize: 4, normalized: true, instanced: true });

const offset = blade.getAttribute("instanceOffset")!;
console.log(offset.instanced, offset.count);  // true 100
offset.setXYZ(57, 1, 0, 2);                    // 12 bytes uploaded on the next draw
```

The attribute is bound to the shader by its name, so it is used by a material whose shader declares
it. WebGPU supports a step of 1 only.

### Index, groups and draw range

```ts
import { Geometry } from "@aura3d/engine/renderer";

const box = Geometry.box();
console.log(box.getIndex()!.length);  // 36
box.clearGroups();
box.addGroup(0, 18, 0);               // three faces with material slot 0
box.addGroup(18, 18, 1);              // three faces with material slot 1
box.setDrawRange(0, 6);               // draw one face only
box.setDrawRange(0, Infinity);        // draw everything again
box.setIndex(null);                   // make it non-indexed
```

`setIndex` with the same number of indices writes them in place and uploads only the index bytes.

### Bounds, normals and tangents

```ts
import { Geometry } from "@aura3d/engine/renderer";

const sphere = Geometry.uvSphere(1, 24, 16, { textured: true });
const box = sphere.computeBoundingBox();          // { min: [-1, -1, -1], max: [1, 1, 1] }
const bound = sphere.computeBoundingSphere();     // { center: [0, 0, 0], radius: 1 }
sphere.computeVertexNormals();                    // smooth normals, weighted by face area
sphere.computeTangents();                         // xyz + handedness in w, from positions, normals and UVs
```

`computeTangents` needs `normal` and `uv`. The handedness is -1 where the UV mapping is mirrored.
When geometry contains relative position morphs, both bounds include all combinations of target
weights between 0 and 1. Recompute the bounds after editing the position or morph data.
The public `geometry.computeBounds` and `geometry.computeBoundingSphere` helpers include the
same envelope when given a custom geometry spec. Compiled custom meshes also retain any
additional padding specified in the authored bounds.

### Transform, merge, expand and copy

```ts
import { Geometry } from "@aura3d/engine/renderer";

const post = Geometry.box().scale(0.2, 2, 0.2).translate(0, 1, 0);
const beam = Geometry.box().scale(2, 0.2, 0.2).rotateY(Math.PI / 4).translate(0, 2, 0);
const moved = beam.center();                       // returns the offset it applied

const frame = Geometry.merge([post, beam], { useGroups: true }); // one geometry, one material slot per source
const faceted = frame.toNonIndexed();              // one vertex per index, for flat shading
const copy = frame.clone();                        // own buffers
frame.applyMatrix4([1, 0, 0, 0,  0, 1, 0, 0,  0, 0, 1, 0,  5, 0, 0, 1]);
```

Positions are transformed by the matrix. Normals and their morph deltas use its inverse transpose.
Tangents and position and tangent morph deltas use its linear part. Direction deltas share the
normalization of their base normal or tangent so the transformed geometry retains its morph behavior
at intermediate weights. Use an invertible affine matrix for geometry with morph targets.
`Geometry.merge` needs the same topology and the same attributes in every source.

`setFromPoints` replaces the positions with a list of points. When the count changes, the other
per-vertex attributes, the index, groups, draw range and morph targets are dropped, because they
describe the previous vertices.

```ts
import { Geometry } from "@aura3d/engine/renderer";

const path = Geometry.lineSegments([[0, 0, 0], [1, 0, 0]]);
path.setFromPoints([[0, 0, 0], [1, 1, 0], [1, 1, 0], [2, 0, 0]]);
```

### Save and load

`toJSON` writes the attributes, index, topology, groups, draw range and morph targets as plain data,
and `Geometry.fromJSON` builds an equal geometry from it. The format is Aura3D's own; it is not the
three.js JSON geometry format.

```ts
import { Geometry } from "@aura3d/engine/renderer";

const text = JSON.stringify(Geometry.box().toJSON());
const restored = Geometry.fromJSON(JSON.parse(text));
```

### The same operations on a geometry description

For a scene built with `geometry.define` and `geometry.custom`, the `geometry` namespace has the
matching functions. Each returns a new description.

```ts
import { geometry, material, scene } from "@aura3d/engine";

const quad = geometry.define({
  positions: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]],
  uvs: [[0, 0], [1, 0], [1, 1], [0, 1]],
  indices: [0, 1, 2, 0, 2, 3]
});

const centred = geometry.center(quad);
const bound = geometry.computeBoundingSphere(quad);       // { center: [0.5, 0.5, 0], radius: 0.707 }
const tangents = geometry.computeTangents(quad);          // Float32Array, xyzw per vertex
const withTangents = geometry.define({ ...quad, tangents });
const placed = geometry.translate(geometry.rotate(geometry.scale(withTangents, [2, 1, 1]), "x", -Math.PI / 2), [0, 0.01, 0]);
const halves = geometry.addGroup(geometry.addGroup(quad, 0, 3, 0), 3, 3, 1);
const firstHalf = geometry.setDrawRange(quad, 0, 3);
const stars = geometry.fromPoints([[0, 0, 0], [1, 2, 0], [-1, 1, 3]]);

const world = scene()
  .add(geometry.custom(placed, { name: "decal", material: material.pbr({ color: "#c9a227" }) }))
  .add(geometry.multiMaterial(halves, [material.pbr({ color: "#a33" }), material.pbr({ color: "#33a" })], { name: "two-tone" }));
```

On a mounted node,
`handle.updateAttribute(name, { array, offset })` rewrites part of an attribute and
`handle.setGeometry(spec)` replaces the geometry.

### What is not covered

- A per-instance attribute added with `setAttribute` is uploaded and bound by name, and is read by a
  material whose shader declares that name. The builtin materials do not read custom per-instance
  attributes; `instances.*` and `instances.mesh` remain the way to draw instanced matrices and colours.
- Half-float (16-bit float) attribute storage is not available.
- A `Geometry` cannot wrap a GPU buffer created outside the engine.
- `toJSON` / `fromJSON` use Aura3D's format and do not read or write three.js JSON.

## Scene graph

There are two ways to hold a node, and both have the methods below:

- A scene built with `scene()` gives you **node handles** at run time: `app.nodes.require(id)` for every
  node that has a runtime id.
- The **`SceneNode` classes** (`Group`, `Mesh`, cameras, lights) are the scene graph the renderer walks
  when you use `Renderer` with a `Scene` directly. They are exported from `@aura3d/engine/renderer`.

None of this depends on the rendering backend, except the render hooks, which run on the forward draw
path of both back ends.

### Face a point

`lookAt` takes a point in world coordinates and turns the node toward it, taking a rotated parent into
account. A target at the node's own position leaves the rotation unchanged.

```ts
import { createAuraApp, primitives, scene } from "@aura3d/engine";

const app = createAuraApp("#app", {
  scene: scene().add(primitives.cone({ name: "turret" }).position(0, 1, 0).runtime({ id: "turret" }))
});
await app.ready();

const turret = app.nodes.require("turret");
turret.lookAt?.([4, 1, -3]);
console.log(turret.getWorldDirection?.()); // [0.8, 0, -0.6]
```

Which axis faces the target:

| Node | Axis that faces the target |
|---|---|
| A node handle (`app.nodes`) | local -Z, the same axis the `lookAt` node option uses |
| `Camera` and `Light` scene nodes | local -Z, their view direction |
| Every other scene node (`Group`, `Mesh`, ...) | local +Z |

`getWorldDirection()` returns that same axis, so it points at the target after a `lookAt`.

```ts
import { Mesh, PerspectiveCamera } from "@aura3d/engine/renderer";

const arrow = new Mesh({ name: "arrow" });
arrow.lookAt([10, 0, 0]);                       // +Z now points along +X
console.log(arrow.getWorldDirection());         // [1, 0, 0]

const camera = new PerspectiveCamera();
camera.transform.setPosition(0, 2, 6);
camera.lookAt([0, 1, 0], [0, 1, 0]);            // second argument: the up direction
```

To place a node facing a point when the scene is built, use the existing option:
`primitives.cone({ lookAt: [4, 1, -3] })`.

### Find nodes in a sub-tree

Lookups search the node itself and everything below it, depth first.

```ts
import { createAuraApp, group, primitives, scene } from "@aura3d/engine";

const car = group("car", [
  primitives.cylinder({ name: "wheel", userData: { side: "left" } }).runtime({ id: "wheel-l" }),
  primitives.cylinder({ name: "wheel", userData: { side: "right" } }).runtime({ id: "wheel-r" }),
  primitives.box({ name: "body" })
]).runtime({ id: "car" });
const app = createAuraApp("#app", { scene: scene().add(car) });
await app.ready();

const root = app.nodes.require("car");
const firstWheel = root.getObjectByName?.("wheel");             // the left wheel
const rightWheel = root.getObjectById?.("wheel-r");
const bySide = root.getObjectByProperty?.("side", "right");     // read from userData
const firstGroup = root.getObjectByProperty?.("kind", "group"); // read from the node: the car itself
```

`getObjectByProperty` reads the property from the node first (`name`, `kind`, `visible`,
`renderOrder`, ...) and from its `userData` when the node has no such member. The scene-node classes
also have `getObjectsByProperty`, which returns every match.

### Traverse

```ts
import { Group, Mesh } from "@aura3d/engine/renderer";

const root = new Group({ name: "root" });
const arm = new Group({ name: "arm" });
const hand = new Mesh({ name: "hand" });
const spare = new Group({ name: "spare", visible: false });
root.addChild(arm);
arm.addChild(hand);
root.addChild(spare);

root.traverse((node) => console.log(node.name));          // root, arm, hand, spare
root.traverseVisible((node) => console.log(node.name));   // root, arm, hand: hidden sub-trees are skipped
hand.traverseAncestors((node) => console.log(node.name)); // arm, root
```

On a node handle, `traverse`, `traverseVisible` and `traverseAncestors` stop when the callback
returns `false`.

### World position, rotation, scale and coordinate conversion

These read the current world transform. No scene update is needed first.

```ts
import { Group, Mesh } from "@aura3d/engine/renderer";

const parent = new Group({ name: "parent" });
parent.transform.setPosition(5, 0, 0);
parent.transform.setScale(2, 2, 2);
const child = new Mesh({ name: "child" });
child.transform.setPosition(1, 0, 0);
parent.addChild(child);

console.log(child.getWorldPosition());       // [7, 0, 0]
console.log(child.getWorldScale());          // [2, 2, 2]
console.log(child.getWorldQuaternion());     // [0, 0, 0, 1]
console.log(child.localToWorld([0, 1, 0]));  // [7, 2, 0]
console.log(child.worldToLocal([7, 2, 0]));  // [0, 1, 0]
```

A node handle has the same six methods: `getWorldPosition`, `getWorldQuaternion`, `getWorldScale`,
`getWorldDirection`, `localToWorld` and `worldToLocal`.

### Move and turn along the node's own axes

```ts
import { Mesh } from "@aura3d/engine/renderer";

const car = new Mesh({ name: "car" });
car.rotateY(Math.PI / 2);                 // also rotateX, rotateZ, rotateOnAxis(axis, angle)
car.translateZ(3);                        // 3 units along its own +Z, which is world +X after the turn
car.translateOnAxis([1, 0, 0], -0.5);     // also translateX, translateY
console.log(car.transform.position);      // [3, 0, 0.5]
```

### Attach and detach, keeping the world position

`attach` moves a node under a new parent without moving it in the world. `detach` takes a child out
of its parent the same way, leaving it at the top level where it was.

```ts
import { Group, Mesh } from "@aura3d/engine/renderer";

const hand = new Group({ name: "hand" });
hand.transform.setPosition(0, 1.4, 0);
const ball = new Mesh({ name: "ball" });
ball.transform.setPosition(2, 0, 0);

hand.attach(ball);                        // picked up: still at (2, 0, 0) in the world
hand.transform.setPosition(0, 2, 0);      // the ball follows the hand
hand.detach(ball);                        // released: stays where it is and no longer follows
console.log(ball.getWorldPosition());     // [2, 0.6, 0]
```

On a node handle, `parent.attach(child)` does the same for mounted nodes.

### Layers, render order, culling and user data

These already existed on both kinds of node and are unchanged: `layers` (`set`, `enable`, `disable`,
`toggle`, `test`), `renderOrder`, `frustumCulled` and `userData`.

```ts
import { Mesh } from "@aura3d/engine/renderer";

const overlay = new Mesh({ name: "overlay", renderOrder: 10, userData: { tool: "gizmo" } });
overlay.layers.set(2);             // drawn only by a camera whose layers include 2
overlay.frustumCulled = false;     // always submitted, never culled against the camera
```

### Clone and copy

`clone()` returns a new node with the same state and, by default, clones of the children. `copy(source)`
writes another node's state onto an existing node: name, visibility, layers, render order, culling
flag, render hooks, user data, local transform and local bounds, plus clones of the source's children
unless you pass `false`. The id and the parent are kept.

```ts
import { Group, Mesh } from "@aura3d/engine/renderer";

const template = new Group({ name: "lamp", renderOrder: 2 });
template.transform.setPosition(0, 3, 0);
template.addChild(new Mesh({ name: "bulb" }));

const second = template.clone();
const third = new Group().copy(template);
const shell = new Group().copy(template, false); // state only, no children
```

### Hooks around a node's draw

`onBeforeRender` runs just before a node's draw is submitted and `onAfterRender` just after, once per
frame for each drawn node. A hidden or culled node calls neither. A node with a hook is drawn on its
own and is not batched with other draws.

```ts
import { Mesh } from "@aura3d/engine/renderer";

const probe = new Mesh({ name: "probe" });
let draws = 0;
probe.onBeforeRender = (_renderer, node) => { node.userData.lastDrawn = performance.now(); };
probe.onAfterRender = () => { draws += 1; };
```

A scene that has a node with a hook cannot be serialized; clear the hooks first.

### What is not covered

- The render hooks are on the scene-node classes. A node handle from `app.nodes` has no per-draw hook.
- There are no shadow-pass hooks (`onBeforeShadow` / `onAfterShadow`).
- `detach`, `copy`, `getObjectsByProperty` and the axis rotate / translate helpers are on the
  scene-node classes only. On a node handle, use `setRotation`, `translate` and `setTransform`.
- Scene nodes are saved with `serializeScene` in Aura3D's own format, not the three.js JSON object
  format.

## Raycasting lines, points, sprites and instances

`raycast` returns every hit along a ray, nearest first; `raycastFirst` returns the nearest one. The ray
is a world ray (`origin`, `direction`) or a camera and a screen position (`camera`, `ndc`, with `ndc`
from -1 to 1 on both axes). Pass `mode: "mesh"` to test real geometry.

Raycasting is CPU-side and does not depend on the rendering backend. The rendered checks compare its
answers with the picture on the WebGL2 and the WebGPU backend.

### Lines and points: a threshold

A line or a point has no surface, so a ray hits it when it passes within a distance you choose, in
world units. Lines and points are only tested when you give that distance.

```ts
import { lines, points, raycast } from "@aura3d/engine";

const wire = lines.line({ name: "wire", points: [[-2, 0, -5], [2, 0, -5], [2, 3, -5]] }).toJSON();
const stars = points({ name: "stars", positions: [[0, 0, -4], [0.3, 0, -8], [3, 0, -6]] }).toJSON();

const hits = raycast(
  { origin: [0, 0.1, 0], direction: [0, 0, -1] },
  { nodes: [wire, stars], mode: "mesh", lineThreshold: 0.25, pointsThreshold: 0.5 }
);
for (const hit of hits) console.log(hit.nodeName, hit.index, hit.distance, hit.distanceToRay);
// stars 0 4 0.1    (point 0, 0.1 away from the ray)
// wire  0 5 0.1    (segment 0)
// stars 1 8 0.316  (point 1)
```

A line or points hit carries:

| Field | Meaning |
|---|---|
| `index` | The segment that was hit (lines) or the point (points), in draw order. A closed `lines.loop` has one more segment than a `lines.line`, from the last vertex back to the first. `lines.segments` has one segment per vertex pair. |
| `distance` | Distance along the ray to the closest approach. |
| `point` | The point on the ray at that distance. |
| `pointOnObject` | The closest point on the line, or the point itself. |
| `distanceToRay` | How far the ray passed from the line center or point. |

For `lines.fat` and `lines.segments` with `worldUnits: true`, the hit radius is half the stroke
width plus `lineThreshold`. Pass `width` to `lines.segments` for a wide stroke on each independent
pair, including edges from `geometry.wireframe`. Line hits measure distance from the centerline
and include a rounded tolerance around each segment endpoint. For pixel-width strokes, convert
pixels to world units at the object's distance. Under a
perspective camera one pixel at view depth `d` is `2 * d * tan(fov / 2) / viewportHeight` world units:

```ts
import { lines, raycastFirst } from "@aura3d/engine";

const view = { position: [0, 0, 10], target: [0, 0, 0], fov: 50, aspect: 16 / 9 } as const;
const viewportHeight = 720;
const pixel = (2 * 10 * Math.tan((view.fov * Math.PI) / 360)) / viewportHeight; // world units per pixel at depth 10
const route = lines.fat({ name: "route", points: [[-3, 0, 0], [3, 0, 0]], width: 6 }).toJSON();

// A 6 px line: accept a ray within 3 px of its centre, plus 2 px of slack for the pointer.
const picked = raycastFirst({ camera: view, ndc: [0.1, 0.005] }, { nodes: [route], mode: "mesh", lineThreshold: 5 * pixel });
```

### Sprites: the camera they face

A sprite is a quad that turns to face the camera, so the query needs the camera the frame was drawn
with. Pass it as `spriteCamera`; sprites are only tested when you do. The hit's `uv` says where on the
quad the ray landed, `(0, 0)` bottom-left to `(1, 1)` top-right.

```ts
import { raycastFirst, sprites } from "@aura3d/engine";

const view = { position: [0, 0, 5], target: [0, 0, 0], fov: 50, aspect: 1 } as const;
const badge = sprites.sprite({ name: "badge", scale: 2 }).toJSON();

const hit = raycastFirst({ camera: view, ndc: [0, 0] }, { nodes: [badge], mode: "mesh", spriteCamera: view });
console.log(hit?.nodeName, hit?.uv); // "badge" [0.5, 0.5]
```

The quad matches what is drawn: the node's scale, its anchor (`center`), its screen-plane rotation,
and, for `sizeAttenuation: false` under a perspective camera, a size that grows with view depth.

### Instances and batches: which one

A hit on an instanced or batched node says which member was hit.

```ts
import { batched, instances, raycastFirst } from "@aura3d/engine";

const row = instances.box({ name: "row", transforms: [{ position: [-3, 0, -5] }, { position: [0, 0, -5] }, { position: [3, 0, -5] }] }).toJSON();
const hit = raycastFirst({ origin: [3, 0, 0], direction: [0, 0, -1] }, { nodes: [row], mode: "mesh" });
console.log(hit?.nodeName, hit?.instanceId); // "row" 2

const crowd = batched.mesh({ maxInstances: 8 });
const member = crowd.addInstance(crowd.addGeometry("box"));
crowd.setMatrixAt(member, [1, 0, 0, 0,  0, 1, 0, 0,  0, 0, 1, 0,  0, 0, -5, 1]);
const batchHit = raycastFirst({ origin: [0, 0, 0], direction: [0, 0, -1] }, { nodes: [crowd.toJSON()], mode: "mesh" });
console.log(batchHit?.batchMemberSlot === member); // true
```

`instances.*` and `instances.mesh` hits carry `instanceId`. `batched.mesh` hits carry
`batchMemberSlot` (the index `addInstance` returned), `batchId` and `batchMemberId`, an identity that
is never reused after a member is deleted.

### Mounted nodes

Pass node handles instead of authored nodes to query a running app at its current transforms. A hidden
node, or a node under a hidden parent, is skipped. A line or points handle is tested against its
current positions, including ones replaced with `setGeometry` or written with `updateAttribute`.
For indexed line geometry, raycasts follow the index buffer and report the hit segment in draw order.

```ts
import { createAuraApp, lines, points, raycast, scene } from "@aura3d/engine";

const app = createAuraApp("#app", {
  scene: scene()
    .add(lines.line({ name: "wire", points: [[-2, 0, 0], [2, 0, 0]] }).position(0, 0, -5).runtime({ id: "wire" }))
    .add(points({ name: "stars", positions: [[0, 0, 0]] }).position(0, 0, -9).runtime({ id: "stars" }))
});
await app.ready();

const hits = raycast(
  { origin: [0, 0, 0], direction: [0, 0, -1] },
  { handles: [app.nodes.require("wire"), app.nodes.require("stars")], mode: "mesh", lineThreshold: 0.05, pointsThreshold: 0.05 }
);
console.log(hits.map((hit) => hit.nodeId)); // ["wire", "stars"]
```

`near`, `far`, `layers`, `firstHitOnly` and `recursive` apply to lines, points and sprites as they do
to meshes.

### What is not covered

- The thresholds are in world units for the whole query. There is no built-in pixel threshold; convert
  as shown above.
- A fat line is tested against its centre line with the threshold you give. Its drawn width is not
  read from the node.
- A point is tested as a sphere of the threshold radius around its position. Its drawn size is not
  read from the node.
- A sprite is tested as its full quad. Transparent parts of its texture still count as a hit.
- Triangle queries on authored nodes test the default material and `material.pbr`. An authored node
  with `material.basic`, `material.lambert` or a custom shader is skipped, as before this change; the
  `unsupported` option reports each skipped node (`"error"` throws, a callback receives it). Lines,
  points and sprites are tested whatever their material.

## Batched meshes: managing geometries

`batched.mesh` draws many instances of several geometries with one material. Geometries can now be
removed and replaced while the batch is in use, not only added. This works the same on the WebGL2 and
the WebGPU backend.

### Add, replace and delete a geometry

```ts
import { batched, material } from "@aura3d/engine";

const props = batched.mesh({ maxInstances: 200, material: material.pbr({ color: "#b98b5a" }) });
const crate = props.addGeometry("box");
const barrel = props.addGeometry("cylinder");

const first = props.addInstance(crate);
props.setMatrixAt(first, [1, 0, 0, 0,  0, 1, 0, 0,  0, 0, 1, 0,  -2, 0, 0, 1]);
props.addInstance(barrel);

// Every instance of `crate` becomes a sphere. Matrices, colours and visibility are kept.
props.setGeometryAt(crate, "sphere");

// Remove the barrel geometry and every instance that uses it.
props.deleteGeometry(barrel);
console.log(props.count, props.geometryCount); // 1 1

// The freed id is reused by the next addGeometry (lowest free id first).
const cone = props.addGeometry("cone");
console.log(cone === barrel); // true
```

| Method | What it does |
|---|---|
| `addGeometry(geometry)` | Registers a geometry and returns its id. Reuses the lowest id freed by `deleteGeometry`. |
| `setGeometryAt(id, geometry)` | Replaces the geometry under an id. Instances keep their id, matrix, colour and visibility. |
| `deleteGeometry(id)` | Removes the geometry and every instance that uses it. Using the id afterwards throws until it is registered again. |
| `geometryCount` | How many geometries are registered. |
| `getGeometryRangeAt(id)` | Where the geometry sits in the batch's shared buffers (below). |
| `optimize()` | Repacks the shared buffers now and reports their size (below). |

A geometry is a primitive name (`"box"`), a primitive with parameters
(`{ primitive: "cone", params: { radius: 1 } }`), a custom geometry spec, or a `Geometry` object. A
`Geometry` object you pass in stays yours: the batch never disposes it. Geometries the batch built
from a name or a spec are disposed when they are replaced or deleted.

`maxVertices` and `maxIndices` are checked on `setGeometryAt` as on `addGeometry`; the geometry being
replaced does not count against the limit.

### Where a geometry sits in the shared buffers

```ts
import { batched } from "@aura3d/engine";

const props = batched.mesh({ maxInstances: 100 });
const crate = props.addGeometry("box");
const ball = props.addGeometry("sphere");

const range = props.getGeometryRangeAt(ball);
console.log(range.vertexStart, range.vertexCount); // 24 221: after the box's 24 vertices
console.log(range.indexStart, range.indexCount);   // 36 1152
console.log(range.start, range.count);             // 36 1152: the draw range, in indices
```

Geometries are packed in id order. A range therefore moves when a geometry with a lower id is added,
replaced or deleted; read it again after such a change. For a geometry without an index, `indexStart`
is -1 and `start` / `count` are in vertices.

### Repack at a moment you choose

The batch repacks its shared buffers by itself before the next draw after any geometry change, so
deleted geometries never stay in GPU memory past the next frame. `optimize()` does that work
immediately, which is useful on a loading screen, and reports the result.

```ts
import { batched } from "@aura3d/engine";

const props = batched.mesh({ maxInstances: 100 });
const crate = props.addGeometry("box");
props.addGeometry("sphere");
props.deleteGeometry(crate);

const packed = props.optimize();
console.log(packed); // { geometries: 1, vertices: 221, indices: 1152, packed: true }
```

`packed` is `false` when the geometries cannot share one buffer because their vertex layouts,
topology or indexing differ (for example `"box"` and `"cylinder"`). Such a batch is still drawn
correctly, one draw per geometry.

### Instances

Unchanged, listed here for completeness: `addInstance(geometryId)`, `deleteInstance(index)`,
`setMatrixAt` / `getMatrixAt`, `setColorAt` / `getColorAt`, `setVisibleAt`, `count`,
`computeBoundingSphere()`. `instances.mesh(geometry, material, count)` has the same per-instance
methods with a settable `count`.

### What is not covered

- `optimize()` does not renumber instances or geometries; ids stay stable. (three.js also keeps ids
  stable.)
- There is no per-batch switch for sorting instances or for culling each instance against the camera
  (`sortObjects`, `perObjectFrustumCulled`), and no `setCustomSort`.
- These geometry methods are on `batched.mesh` only. `instances.mesh` has one geometry, fixed when it
  is created.
- A render worker follows these changes only for geometries given by name or spec. A batch holding a
  `Geometry` object cannot be mirrored to a worker, as before.

## Curves and shapes

The curve and shape classes are in `@aura3d/engine/math`. They are plain maths with no rendering
backend involved.

### A path with several outlines and holes

`ShapePath` is for drawings made of several closed outlines, like an SVG path or a font glyph. Each
`moveTo` starts a new sub-path. `toShapes()` sorts the sub-paths into filled shapes and the holes
inside them, ready for `primitives.shape` or `primitives.extrude`.

```ts
import { primitives } from "@aura3d/engine";
import { ShapePath } from "@aura3d/engine/math";

// The letter "O": an outer ring drawn clockwise and an inner one drawn the other way.
const glyph = new ShapePath();
glyph.moveTo(0, 0).lineTo(0, 4).lineTo(3, 4).lineTo(3, 0).lineTo(0, 0);
glyph.moveTo(1, 1).lineTo(2, 1).lineTo(2, 3).lineTo(1, 3).lineTo(1, 1);

const shapes = glyph.toShapes();
console.log(shapes.length, shapes[0]!.holes.length); // 1 1

const flat = primitives.shape({ name: "o-flat", params: { shape: shapes[0] } });
const solid = primitives.extrude({ name: "o-solid", params: { shape: shapes[0], depth: 0.5, bevelEnabled: false } });
```

The flat shape is 3 by 4 units with the hole cut out. An extrusion adds a bevel by default, which
makes the solid slightly larger than the outline (0.1 on each side); `bevelEnabled: false` keeps the
exact outline.

To sweep the outline along a 3D curve, provide either `params.path` or `params.extrudePath`.
`params.steps` controls sampling along the sweep, and `params.curveSegments` controls sampling
along curves in the outline. The outline defaults to 12 segments per curve.

How sub-paths are sorted:

- Direction decides. A sub-path drawn clockwise (with y up) is an outline and one drawn
  counter-clockwise is a hole. That is the convention of SVG and of most fonts, whose y axis points
  down. Pass `true` to `toShapes` for the opposite convention.
- A hole goes to the smallest outline that contains it, so an island inside a hole gets its own holes.
- A path with one sub-path is always one shape, whichever way it is drawn.
- A hole that is inside no outline is kept as a shape of its own.
- Sub-paths with fewer than three distinct points, or with no area, are ignored.

For the Three.js r187 fill rules on nested simple outlines, use
`toShapes({ fillRule: "nonzero" })` or `toShapes({ fillRule: "evenodd" })`. With nonzero fill,
two concentric outlines drawn in the same direction fill the center. With even-odd fill,
the inner outline cuts out a hole. Cloning a shape also clones its outline and holes.

Sub-paths can be curved: `quadraticCurveTo`, `bezierCurveTo` and `splineThru` work as on `Path`.

```ts
import { ShapePath } from "@aura3d/engine/math";

const leaf = new ShapePath();
leaf.moveTo(0, 0).quadraticCurveTo(2, 4, 4, 0).quadraticCurveTo(2, -4, 0, 0);
const [shape] = leaf.toShapes();
console.log(shape!.getPoints(12).length); // 25: each arc sampled in 12 steps, closing point included once
```

### Interpolation helpers

The three scalar functions the curve classes are built on are exported, for code that evaluates a
curve one coordinate at a time.

```ts
import { CatmullRom, CubicBezier, QuadraticBezier } from "@aura3d/engine/math";

// t runs from 0 to 1. Call once per axis.
const x = CatmullRom(0.5, 0, 1, 2, 3);      // 1.5: between the two middle values, shaped by the outer two
const y = QuadraticBezier(0.5, 0, 10, 0);   // 5: start, control, end
const z = CubicBezier(0.5, 0, 0, 8, 8);     // 4: start, two controls, end
```

### What is not covered

- `ShapePath` does not parse SVG path strings (`"M 0 0 L 4 0 ..."`). Build it with the drawing
  methods, or load SVG files through the asset loaders.
- `toShapes` decides by drawing direction only. It does not apply the non-zero or even-odd fill rules
  to self-intersecting or overlapping sub-paths, which three.js's SVG loader handles separately.
- The triangulator behind `primitives.shape` stops with an error on very complex input (more than
  4096 holes, or beyond its work budget) instead of returning a partial result.
