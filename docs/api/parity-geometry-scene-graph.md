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
- The **`Geometry` object** is what the renderer draws. It is exported from `@aura3d/engine/renderer`
  (and from `@aura3d/rendering`). Its methods change the geometry in place and upload only what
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
import { Geometry } from "@aura3d/engine/renderer";
import { MockRenderDevice } from "@aura3d/rendering";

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
