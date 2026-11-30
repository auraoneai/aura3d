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

Positions are transformed by the matrix, normals by its inverse transpose (so they stay perpendicular
under a non-uniform scale), tangents and morph deltas by its linear part. The matrix must be
invertible. `Geometry.merge` needs the same topology and the same attributes in every source.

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

const placed = geometry.translate(geometry.rotate(geometry.scale(quad, [2, 1, 1]), "x", -Math.PI / 2), [0, 0.01, 0]);
const centred = geometry.center(quad);
const bound = geometry.computeBoundingSphere(quad);       // { center: [0.5, 0.5, 0], radius: 0.707 }
const tangents = geometry.computeTangents(quad);          // Float32Array, xyzw per vertex
const halves = geometry.addGroup(geometry.addGroup(quad, 0, 3, 0), 3, 3, 1);
const firstHalf = geometry.setDrawRange(quad, 0, 3);
const stars = geometry.fromPoints([[0, 0, 0], [1, 2, 0], [-1, 1, 3]]);

const world = scene()
  .add(geometry.custom(placed, { name: "decal", material: material.pbr({ color: "#c9a227" }) }))
  .add(geometry.multiMaterial(halves, [material.pbr({ color: "#a33" }), material.pbr({ color: "#33a" })], { name: "two-tone" }));
```

`geometry.applyMatrix4`, `geometry.computeNormals`, `geometry.computeBounds`, `geometry.merge` and
`geometry.toNonIndexed` already existed and are unchanged. On a mounted node,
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

